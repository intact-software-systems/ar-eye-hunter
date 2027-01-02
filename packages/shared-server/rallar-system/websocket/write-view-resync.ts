import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';

import { toViewResyncMessage } from './to-view-resync-message.ts';

export interface ViewResyncInput {
    readonly messageId: string;
    readonly createdAtEpochMs: number;
}

/** Re-read authority after LISTEN readiness: existing sockets remain open, and no private identifiers cross scopes. */
export function writeViewResync(service: WsQueueBoxServerService, input: ViewResyncInput): void {
    service.sessionViewObservers.resync();
    service.sendToTargetsWithResult({
        message: toViewResyncMessage({ ...input, serverPeerId: service.name }),
        sentPositions: null,
        requireAuthenticatedRecipient: true
    });
}
