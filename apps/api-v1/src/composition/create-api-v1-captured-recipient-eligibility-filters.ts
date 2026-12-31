import type { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import type { WsCapturedRecipientEligibilityFilters } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { readAuthorisedWsConnectionIdentity } from '../runtime/rtc-topology/authorised-ws-connection-registry.ts';
import {
    filterDurablyLiveWsSessionIds,
    type FilterDurablyLiveWsSessionIdsInput
} from '../services/filter-durably-live-ws-session-ids.ts';
import { filterEligibleDurableWsSessionIds } from '../services/filter-eligible-live-ws-session-ids.ts';
import { filterGrantedWsRecipientSessionIds } from '../services/filter-granted-ws-recipient-session-ids.ts';
import { filterKeptCopyWsSessionIds } from '../services/filter-kept-copy-ws-session-ids.ts';
import { filterRoomAudienceWsSessionIds } from '../services/filter-room-audience-ws-session-ids.ts';

export interface CreateApiV1CapturedRecipientEligibilityFiltersInput {
    readonly socketServer: JsonWebSocketServer;
    readonly grantedTopics: WsGrantedTopicSet;
    readonly serverPeerId: string;
    readonly readPublicationAuthority: FilterDurablyLiveWsSessionIdsInput['readPublicationAuthority'];
    readonly readPrincipalSessions: FilterDurablyLiveWsSessionIdsInput['readPrincipalSessions'];
    readonly nowEpochMs: () => number;
}

/**
 * Durable presence judges a captured row at the dequeue and the retry; this instance's open sockets judge it at send,
 * re-reading a granted row's subscriptions only for a send its dequeue did not judge. The room's audience judges the
 * frozen recipients a granted row's route left out at its dequeue. A kept copy's recipient is judged by its grant or
 * its membership, read fresh, on the socket it has open here.
 */
export function createApiV1CapturedRecipientEligibilityFilters(
    input: CreateApiV1CapturedRecipientEligibilityFiltersInput
): WsCapturedRecipientEligibilityFilters {
    const { socketServer, grantedTopics, serverPeerId, readPublicationAuthority, readPrincipalSessions, nowEpochMs } =
        input;
    return {
        durable: async (captured) =>
            await filterDurablyLiveWsSessionIds({
                ...captured,
                grantedTopics,
                serverPeerId,
                readPublicationAuthority,
                readPrincipalSessions,
                nowEpochMs: nowEpochMs()
            }),
        local: async (captured) => {
            const nowMs = nowEpochMs();
            return await filterGrantedWsRecipientSessionIds({
                ...captured,
                durableEligibleSessionIds: filterEligibleDurableWsSessionIds({ ...captured, socketServer, nowMs }),
                grantedTopics,
                serverPeerId,
                departedPublisher: 'refused',
                readPublicationAuthority,
                nowEpochMs: nowMs
            });
        },
        socket: (captured) =>
            Promise.resolve(filterEligibleDurableWsSessionIds({
                ...captured,
                socketServer,
                nowMs: nowEpochMs()
            })),
        roomAudience: async (candidates) =>
            await filterRoomAudienceWsSessionIds({ ...candidates, readPublicationAuthority, nowEpochMs: nowEpochMs() }),
        keptCopy: async (captured) => {
            const nowMs = nowEpochMs();
            const openSessionIds = filterEligibleDurableWsSessionIds({ ...captured, socketServer, nowMs });
            return await filterKeptCopyWsSessionIds({
                ...captured,
                principalIdBySessionId: readPrincipalIdBySessionId(socketServer, openSessionIds),
                grantedTopics,
                serverPeerId,
                readPublicationAuthority,
                nowEpochMs: nowMs
            });
        }
    };
}

function readPrincipalIdBySessionId(
    socketServer: JsonWebSocketServer,
    sessionIds: readonly string[]
): ReadonlyMap<string, string> {
    return new Map(sessionIds.flatMap((sessionId) => {
        const connection = socketServer.connections.get(sessionId);
        const identity = connection && readAuthorisedWsConnectionIdentity(connection);
        return identity ? [[sessionId, identity.principalId]] : [];
    }));
}
