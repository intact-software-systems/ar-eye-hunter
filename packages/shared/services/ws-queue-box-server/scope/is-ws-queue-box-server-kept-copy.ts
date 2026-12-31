import { readALTargetGroupRef, type ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALOutboundCopyAttempt } from '../../../alm/outbound/attempt-identity/to-al-outbound-copy-attempt.ts';
import type { ConnectionContext } from '../../../websocket/json-web-socket-server.ts';
import type { WsQueueBoxServerPreparedMessage } from '../ws-queue-box-server-outbound-planning.ts';

/** A copy prepared for one recipient's connection. */
export type WsQueueBoxServerPreparedRecipient = Extract<
    WsQueueBoxServerPreparedMessage,
    { kind: 'recipient' | 'scoped-recipient' | 'room-recipient' | 'invalidated-session'; }
>;

export interface IsWsQueueBoxServerKeptCopyInput {
    readonly prepared: Pick<WsQueueBoxServerPreparedRecipient, 'kind'>;
    readonly message: ALMessage;
    readonly lifecycle: ALOutboundCopyAttempt;
    readonly connection: Pick<ConnectionContext, 'createdAtEpochMs'>;
}

/**
 * Whether a room copy was kept since its audience was judged (D1491): it is a resend, an earlier attempt on it failed,
 * or its connection is newer than the copy, which therefore waited for it. A first copy to the connection it was
 * planned for is none: its dequeue judged it.
 */
export function isWsQueueBoxServerKeptCopy(
    { prepared, message, lifecycle, connection }: IsWsQueueBoxServerKeptCopyInput
): boolean {
    return (prepared.kind === 'recipient' || prepared.kind === 'room-recipient') &&
        readALTargetGroupRef(message) !== undefined &&
        (!lifecycle.firstAttempt || connection.createdAtEpochMs > lifecycle.plannedAtMs);
}
