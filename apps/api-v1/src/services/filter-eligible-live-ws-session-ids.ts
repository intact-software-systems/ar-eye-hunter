import type { LiveWsNotice } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import {
    decideRouteRule,
    getRouteRule
} from '@shared-server/rallar-system/websocket/session-route/route-rule-experiment.ts';
import { validateALOutboundRecipientScope } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import { readWsQueueBoxServerScopedTargetScope } from '@shared/services/ws-queue-box-server/scope/requires-ws-queue-box-server-recipient-scope.ts';
import type { CapturedWsRecipientEligibilityInputDto } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { readAuthorisedWsConnectionEligibility } from '../runtime/rtc-topology/authorised-ws-connection-registry.ts';

export interface FilterEligibleLiveWsSessionIdsInput {
    readonly socketServer: JsonWebSocketServer;
    readonly candidateSessionIds: readonly string[];
    readonly notice: LiveWsNotice;
    readonly nowMs: number;
}

/** The socket and scope half of a captured re-check: a granted row's generations are the publication port's to compare. */
export interface FilterEligibleDurableWsSessionIdsInput
    extends Omit<CapturedWsRecipientEligibilityInputDto, 'capturedConnectionGenerationIds'> {
    readonly socketServer: JsonWebSocketServer;
    readonly nowMs: number;
}

export function filterEligibleDurableWsSessionIds(input: FilterEligibleDurableWsSessionIdsInput): readonly string[] {
    const scope = input.recipientScope;
    const targets = input.message.targets;
    const targetScope = readWsQueueBoxServerScopedTargetScope(input.message);
    if (!scope || validateALOutboundRecipientScope(scope).length > 0) {
        return [];
    }
    if (
        targets?.mode !== 'unicast' &&
        (!targetScope || targetScope.applicationId !== scope.applicationId ||
            targetScope.workspaceId !== scope.workspaceId)
    ) {
        return [];
    }
    const eligible: string[] = [];
    for (const sessionId of new Set(input.candidateSessionIds)) {
        const connection = input.socketServer.connections.get(sessionId);
        if (!connection?.isOpen) {
            continue;
        }
        const facts = readAuthorisedWsConnectionEligibility(connection);
        if (
            facts && facts.expiresAtEpochMs > input.nowMs &&
            facts.scope.applicationId === scope.applicationId &&
            facts.scope.workspaceId === scope.workspaceId
        ) {
            eligible.push(sessionId);
        }
    }
    return eligible;
}

export function filterEligibleLiveWsSessionIds(input: FilterEligibleLiveWsSessionIdsInput): readonly string[] {
    const eligible: string[] = [];
    for (const sessionId of new Set(input.candidateSessionIds)) {
        const connection = input.socketServer.connections.get(sessionId);
        if (!connection?.isOpen) {
            continue;
        }
        const facts = readAuthorisedWsConnectionEligibility(connection);
        if (!facts || facts.expiresAtEpochMs <= input.nowMs) {
            continue;
        }
        const audience = input.notice.delivery === 'inline' ? input.notice.audience : undefined;
        const scope = input.notice.scope;
        if (
            scope !== undefined &&
            (facts.scope.applicationId !== scope.applicationId || facts.scope.workspaceId !== scope.workspaceId)
        ) {
            continue;
        }
        if (audience?.mode === 'principal' && facts.principalId !== audience.principalRef.principalId) {
            continue;
        }
        // EXPERIMENT (route rule, never merge): a unicast notice is written only where the view says so. A receiving
        // process publishes nothing, so `refuse` and `not-here` both leave the socket unwritten.
        if (
            getRouteRule() !== 'today' && isPeerLiveWsNotice(input.notice) &&
            decideRouteRule(sessionId, connection, 'subscriber') !== 'write'
        ) {
            continue;
        }
        eligible.push(sessionId);
    }
    return eligible;
}

/** EXPERIMENT (route rule, never merge): an RTC signal's notice, and the server's own unicast, name a peer audience. */
function isPeerLiveWsNotice(notice: LiveWsNotice): boolean {
    return (notice.delivery === 'inline' ? notice.audience.mode : notice.audienceMode) === 'peer';
}
