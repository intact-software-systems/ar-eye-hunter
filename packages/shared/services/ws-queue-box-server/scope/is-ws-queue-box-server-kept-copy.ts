import { readALTargetGroupRef, type ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ConnectionContext } from '../../../websocket/json-web-socket-server.ts';

/** How long the judgement a copy was planned on serves its send, as D1235 bounds a room message already on its way. */
const PLANNED_JUDGEMENT_LIFETIME_MS = 2_000;

export interface IsWsQueueBoxServerKeptCopyInput {
    readonly message: ALMessage;
    /** When the copy was planned, by the clock of the process that planned it. */
    readonly plannedAtMs: number;
    readonly connection: Pick<ConnectionContext, 'createdAtEpochMs'>;
    readonly nowMs: number;
}

/**
 * Whether a room copy needs a judgement of its own before its send (D1491). The judgement it was planned on serves for
 * two seconds, and only a connection that was open two seconds before the plan: the planning process's clock may be
 * ahead of this one's.
 */
export function isWsQueueBoxServerKeptCopy(
    { message, plannedAtMs, connection, nowMs }: IsWsQueueBoxServerKeptCopyInput
): boolean {
    return readALTargetGroupRef(message) !== undefined &&
        (nowMs - plannedAtMs >= PLANNED_JUDGEMENT_LIFETIME_MS ||
            connection.createdAtEpochMs > plannedAtMs - PLANNED_JUDGEMENT_LIFETIME_MS);
}
