import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ClientPrincipalRef } from '@shared/api/client-types.ts';
import type { WsServerResolvedRecipient } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { isClientSnapshotSessionLive } from '../../presence/snapshot-presence.ts';
import type { WsServerTargetResolutionOptions } from './ws-server-target-resolution-options.ts';

export interface ResolveWsPrincipalSessionRecipientsInput {
    readonly principalRef: ClientPrincipalRef;
    readonly message: ALMessage;
    readonly webSocketServer: JsonWebSocketServer;
    readonly options: WsServerTargetResolutionOptions;
}

/** The principal's live sessions with an open socket here; none while its client snapshot is not cached. */
export function resolveWsPrincipalSessionRecipients(
    input: ResolveWsPrincipalSessionRecipientsInput
): readonly WsServerResolvedRecipient[] {
    const { principalRef } = input;
    const snapshot = input.options.findClientSnapshotByRef?.(
        principalRef,
        input.message
    );
    if (
        !snapshot ||
        snapshot.principal.applicationId !== principalRef.applicationId ||
        snapshot.principal.principalId !== principalRef.principalId ||
        snapshot.principal.workspaceId !== principalRef.workspaceId
    ) {
        return [];
    }
    const nowEpochMs = input.options.now?.() ?? Date.now();
    return snapshot.activeSessions
        .filter((session) =>
            isClientSnapshotSessionLive(session, nowEpochMs) &&
            input.webSocketServer.connections.get(session.sessionId)?.isOpen
        )
        .map((session) => ({
            peerId: session.sessionId,
            connectionId: session.sessionId
        }));
}
