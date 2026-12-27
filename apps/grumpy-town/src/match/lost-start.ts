import type { TownMatchSession } from './town-match-session.ts';
import type { TownMatchState } from './town-match.ts';

interface PressedStart {
    readonly match: TownMatchState;
    /** Everything the press asked for is sent, or was given up. */
    isSent: boolean;
    /** Who was in the lobby at the press and has been missing from it since. */
    readonly away: Set<string>;
}

type StartView = Pick<TownMatchSession.View, 'isDirector' | 'match' | 'isStartPending'>;

/**
 * Whether the host's press on "Start round" was lost, with a player the lobby lost sight of or with a request that got no
 * answer. A start does not wait: a round that starts by itself later would surprise everyone.
 */
export class LostStart {
    private pressed: PressedStart | undefined;

    /** A second press while the first is still being sent does nothing, as its start does. */
    async press(match: TownMatchState, start: () => Promise<void>): Promise<void> {
        if (this.pressed?.match.matchId === match.matchId && !this.pressed.isSent) {
            return;
        }
        const pressed: PressedStart = { match, isSent: false, away: new Set() };
        this.pressed = pressed;
        try {
            await start();
        }
        finally {
            pressed.isSent = true;
        }
    }

    /** What the host reads; empty unless a pressed start did not take effect. */
    describe({ isDirector, match, isStartPending }: StartView): string {
        if (match && (match.phase !== 'lobby' || match.matchId !== this.pressed?.match.matchId)) {
            this.pressed = undefined;
        }
        if (!this.pressed || !match || !isDirector) {
            return '';
        }
        const { match: { members }, away, isSent } = this.pressed;
        for (const { id } of members.filter((member) => !match.members.some((present) => present.id === member.id))) {
            away.add(id);
        }
        return !isSent || isStartPending
            ? ''
            : toLostStartText(members.filter(({ id }) => away.has(id)).map(({ displayName }) => displayName));
    }
}

function toLostStartText(away: readonly string[]): string {
    const reason = away.length === 0
        ? 'The round did not start.'
        : `The round did not start, because the town lost sight of ${away.join(' and ')} for a moment.`;
    return `${reason} Press Start round again once everyone is ready.`;
}
