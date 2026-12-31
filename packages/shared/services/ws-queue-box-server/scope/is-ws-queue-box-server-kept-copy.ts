import { readALTargetGroupRef, type ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALOutboundCopyAttempt } from '../../../alm/outbound/attempt-identity/to-al-outbound-copy-attempt.ts';
import type { ConnectionContext } from '../../../websocket/json-web-socket-server.ts';
import type { WsQueueBoxServerPreparedMessage } from '../ws-queue-box-server-outbound-planning.ts';

/** How long the judgement a copy was planned on serves its send, as D1235 bounds a room message already on its way. */
const PLANNED_JUDGEMENT_LIFETIME_MS = 2_000;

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
    readonly nowMs: number;
}

/**
 * Whether a room copy was kept since the dequeue or the repair that planned it judged its audience (D1491): an earlier
 * attempt on it failed, its connection is newer than the copy, which therefore waited for it, or it is two seconds old.
 * A copy sent at once to the connection it was planned for is none.
 */
export function isWsQueueBoxServerKeptCopy(
    { prepared, message, lifecycle, connection, nowMs }: IsWsQueueBoxServerKeptCopyInput
): boolean {
    return (prepared.kind === 'recipient' || prepared.kind === 'room-recipient') &&
        readALTargetGroupRef(message) !== undefined &&
        (!lifecycle.firstAttempt || connection.createdAtEpochMs > lifecycle.plannedAtMs ||
            nowMs - lifecycle.plannedAtMs >= PLANNED_JUDGEMENT_LIFETIME_MS);
}
