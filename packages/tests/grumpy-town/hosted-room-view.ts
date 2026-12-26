import type { TownMatchRoom } from '../../../apps/grumpy-town/src/match/town-match-room.ts';
import type { TownMatchIdentity } from '../../../apps/grumpy-town/src/match/town-match.ts';

/** The room as its appointed host's page sees it. */
export function toHostedRoomView(
    host: TownMatchIdentity,
    members: readonly TownMatchIdentity[],
    epoch: number
): TownMatchRoom.View {
    return {
        director: {
            role: 'director',
            state: 'fresh',
            isDirector: true,
            isFresh: true,
            active: true,
            freshness: 'fresh',
            nowEpochMs: 0,
            appointment: {
                version: 1,
                mode: 'appointed-spa',
                heartbeatTtlMs: 11_000,
                epoch,
                sessionId: host.sessionId,
                principalId: host.id,
                appointedAtEpochMs: 0
            }
        },
        members,
        departedIds: [],
        appointmentEligibility: { allowed: true, status: 'allowed' }
    };
}
