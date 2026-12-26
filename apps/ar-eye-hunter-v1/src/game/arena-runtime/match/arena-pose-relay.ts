import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarTypedMessageChannel } from '@shared-web/browser/rallar.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { GAME_DIRECTOR_TOPIC_ID, type GameRealtimeMessage } from '../../arena-contracts.ts';
import type { ArenaRallarGameMatchHandle } from '../../rallar-game-match-adapter.ts';

export type ArenaPoseIntent = Extract<GameRealtimeMessage, { kind: 'player-pose-intent'; }>;

const ARENA_RELAYED_POSE_TTL_MS = 1_000;
/** The director shows positions at its pose frame's pace, so a faster relay would be work for nothing. */
const ARENA_RELAYED_POSE_INTERVAL_MS = 100;

/**
 * Sends the page's position to the director. In a room of five or more the layout may leave a player without a
 * direct link to the director; the position then goes through the other players' links, as shots and hits do. It
 * never goes over the WebSocket, where each position would cost the server stored rows.
 */
export class ArenaDirectorPoseSender {
    private readonly nowMonotonicMs: () => number;
    private newest: ArenaPoseIntent | undefined;
    private nextRelayAtMonotonicMs = 0;

    constructor(nowMonotonicMs: () => number) {
        this.nowMonotonicMs = nowMonotonicMs;
    }

    async send(match: ArenaRallarGameMatchHandle, intent: ArenaPoseIntent): Promise<void> {
        this.newest = intent;
        const sent = await match.sendInput(intent);
        if (sent.status === 'not-ready') {
            await this.relayNewest(match);
        }
    }

    /** A link that is still opening refuses a position after up to a second, so the newest one goes, not the refused. */
    private async relayNewest(match: ArenaRallarGameMatchHandle): Promise<void> {
        const nowMonotonicMs = this.nowMonotonicMs();
        const { directorIsFresh, directorPeerId } = match.status();
        const roomRef = rallar.rooms.state().currentRoomRef;
        const intent = this.newest;
        if (
            !intent || !roomRef || !directorIsFresh || !directorPeerId ||
            directorPeerId === intent.pose.sessionId || nowMonotonicMs < this.nextRelayAtMonotonicMs
        ) {
            return;
        }
        this.nextRelayAtMonotonicMs = nowMonotonicMs + ARENA_RELAYED_POSE_INTERVAL_MS;
        await openArenaPoseChannel(roomRef).sendRtc(intent, {
            recipientPeerIds: [directorPeerId],
            ttlMs: ARENA_RELAYED_POSE_TTL_MS,
            reliability: 'best-effort',
            ack: 'none'
        });
    }
}

(globalThis as any).__trialUsage = () => { try { return rallar.messages.readUsage(); } catch (error) { return String(error); } };
export function openArenaPoseChannel(roomRef: GroupRef): RallarTypedMessageChannel<GameRealtimeMessage> {
    return rallar.messages.room<GameRealtimeMessage>({
        topicId: GAME_DIRECTOR_TOPIC_ID,
        typeId: `${GAME_DIRECTOR_TOPIC_ID}.pose.v1`,
        purpose: 'notification',
        access: 'members',
        roomRef
    });
}
