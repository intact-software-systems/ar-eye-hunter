import type { MatchmakingPartyStart } from './matchmaking-party-search.ts';
import type { MatchmakingIntent } from './matchmaking-pool.ts';
import type { MatchmakingService } from './matchmaking-service.ts';

/** The stored command with what was read for it: the gathering, the party or the end of an earlier session. */
export function toMatchmakingIntent(
    read: MatchmakingService.Read,
    capturedAtEpochMs: number,
    party: MatchmakingPartyStart | null
): MatchmakingIntent {
    const { command } = read;
    const actor = {
        principalId: command.principalId,
        sessionId: command.sessionId,
        sessionIssuedAtEpochMs: command.sessionIssuedAtEpochMs,
        sessionExpiresAtEpochMs: command.sessionExpiresAtEpochMs,
        capturedAtEpochMs
    };
    if (command.request.action === 'start-event') {
        const gathering = read.eventAuthority?.gathering;
        if (!gathering) {
            throw new TypeError('An event search requires its admitted gathering');
        }
        return { ...actor, action: 'start-event', searchId: command.request.searchId, gathering };
    }
    if (command.request.action === 'start-party') {
        if (party === null) {
            throw new TypeError('Party search intent requires its admitted roster');
        }
        return { ...command.request, ...actor, party };
    }
    const { action, searchId } = command.request;
    return action === 'cancel'
        ? { ...actor, action, searchId, beganInEndedSession: read.searchBeganInEndedSession }
        : { ...actor, action, searchId };
}
