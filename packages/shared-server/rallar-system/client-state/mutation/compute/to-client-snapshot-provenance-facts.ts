import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALOutboundAdmittedConnectionsWithin } from '@shared/alm/outbound/admission/admitted-connections/al-outbound-admitted-connections.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { ClientPrincipalRef } from '@shared/api/client-types.ts';

import type { PrincipalStateSyncAudience } from '../../../state-sync/state-sync-principal-audience.ts';
import type {
    WsOutboxProvenanceFacts,
    WsOutboxScopedPrincipalBroadcastTarget,
    WsOutboxScopedUnicastTarget
} from '../../../websocket/outbox/ws-outbox-provenance.ts';

export interface ToClientSnapshotProvenanceFactsInput {
    readonly message: ALMessage;
    readonly principalRef: ClientPrincipalRef;
    readonly audience: PrincipalStateSyncAudience;
    readonly expiresAtMs: number;
}

/**
 * A state-sync row's proof: a unicast names its peer; a principal broadcast names the co-member sessions for the
 * co-member view and the principal's own sessions for anything else; any other row has none.
 */
export function toClientSnapshotProvenanceFacts(
    input: ToClientSnapshotProvenanceFactsInput
): WsOutboxProvenanceFacts | null {
    const { message, principalRef, audience, expiresAtMs } = input;
    const targets = message.targets;
    if (targets?.mode !== 'unicast' && !(targets?.mode === 'broadcast' && targets.scope === 'principal')) {
        return null;
    }
    if (
        targets.mode === 'broadcast' && (
            targets.principalRef?.applicationId !== principalRef.applicationId ||
            targets.principalRef.workspaceId !== principalRef.workspaceId ||
            targets.principalRef.principalId !== principalRef.principalId
        )
    ) {
        throw new TypeError('Client state-sync principal target differs from the accepted snapshot');
    }
    const target = targets.mode === 'unicast'
        ? toScopedUnicastTarget(targets.toPeerId, principalRef)
        : toScopedPrincipalBroadcastTarget(
            principalRef,
            message.route.topicId === AppTopics.clientStateCoMemberView
                ? audience.coMemberSessionIds
                : audience.ownSessionIds
        );
    return {
        message,
        producerKind: 'state-sync',
        expiresAtMs,
        target,
        ...toALOutboundAdmittedConnectionsWithin(audience.admittedConnections, target.admittedAudience)
    };
}

function toScopedUnicastTarget(peerId: string, principalRef: ClientPrincipalRef): WsOutboxScopedUnicastTarget {
    return {
        kind: 'scoped-unicast',
        peerId,
        scope: {
            applicationId: principalRef.applicationId,
            workspaceId: principalRef.workspaceId
        },
        admittedAudience: [peerId]
    };
}

function toScopedPrincipalBroadcastTarget(
    principalRef: ClientPrincipalRef,
    admittedAudience: readonly string[]
): WsOutboxScopedPrincipalBroadcastTarget {
    return {
        kind: 'scoped-principal-broadcast',
        principalRef: {
            applicationId: principalRef.applicationId,
            workspaceId: principalRef.workspaceId,
            principalId: principalRef.principalId
        },
        admittedAudience
    };
}
