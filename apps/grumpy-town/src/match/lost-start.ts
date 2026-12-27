import type { TownMatchSession } from './town-match-session.ts';
import type { TownMatchMember, TownMatchState } from './town-match.ts';

interface PressedStart {
    readonly matchId: string;
    readonly members: readonly TownMatchMember[];
    /** Whom the lobby lost sight of between the press and the loss of the start. */
    readonly away: Set<string>;
    /** Everything the press asked for is sent, or was given up. */
    isSent: boolean;
    isLost: boolean;
}

/**
 * Whether the host's press on "Start round" was lost, with a player the lobby lost sight of or with a request that got no
 * answer. A start does not wait: a round that starts by itself later would surprise everyone (D1411).
 */
export class LostStart {
    private pressed: PressedStart | undefined;

    /** A second press while the first is still being sent does nothing, as its start does. */
    async press({ matchId, members }: TownMatchState, start: () => Promise<void>): Promise<void> {
        if (this.pressed?.matchId === matchId && !this.pressed.isSent) {
            return;
        }
        const pressed: PressedStart = { matchId, members, away: new Set(), isSent: false, isLost: false };
        this.pressed = pressed;
        try {
            await start();
        }
        finally {
            pressed.isSent = true;
        }
    }

    /** Called for each view of the match. A host whose own connection is lost still hosts, as far as the page knows. */
    observe({ available, isDirector, isStartPending, match, presentIds }: TownMatchSession.View): void {
        const pressed = this.pressed;
        if (!pressed || !match) {
            return;
        }
        if (match.matchId !== pressed.matchId || match.phase !== 'lobby' || (available && !isDirector)) {
            this.pressed = undefined;
            return;
        }
        if (!pressed.isLost) {
            // A page without its connection loses sight of everyone, and the town need not have.
            pressed.members.filter(({ id }) => available && !presentIds.includes(id))
                .forEach(({ id }) => pressed.away.add(id));
            pressed.isLost = pressed.isSent && !isStartPending;
        }
    }

    /** What the host reads; empty unless a pressed start did not take effect. */
    toText(): string {
        if (!this.pressed?.isLost) {
            return '';
        }
        const { away, members } = this.pressed;
        const names = members.filter(({ id }) => away.has(id)).map(({ displayName }) => displayName);
        const reason = names.length === 0 ? '' : `, because the town lost sight of ${names.join(' and ')}`;
        return `The round did not start${reason}. Press Start round again once everyone is ready.`;
    }
}
