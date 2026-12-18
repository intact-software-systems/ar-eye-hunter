import { EntityStatus, type ResourceEntry } from '../../../queuebox/ResourceEntry.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import type { ALInboundDeliveryPredecessor } from '../al-inbound-durable-effect-store.ts';
import type { ALInboundOrderedDeliverySnapshot } from '../al-inbound-ordering-validation.ts';

/** The ends of a delivery row no attempt follows: the attempts ran out, or one ended unretryable. */
const AL_SESSION_UNFINISHED_STATUSES: ReadonlySet<EntityStatus> = new Set([
    EntityStatus.FAILED,
    EntityStatus.NON_RETRYABLE
]);

/**
 * What a session's delivery after a slot waits on, where the status alone of the row the slot names decides it. A
 * session cannot tell why a delivery ended for good, nor whether its app received the copy, so a row `FAILED` or
 * `NON_RETRYABLE` is `unfinished`, its copy told in its place, as when the tab that held its last attempt died; and a
 * row gone while its slot lives is waited on, as the look tells the copy once its slot ends. `undefined` for any other
 * row, and at the WS server, which read the row's owner.
 */
export function resolveALSessionRowPredecessor(
    entry: ResourceEntry | undefined,
    slot: Pick<ALInboundOrderedDeliverySnapshot, 'trackKey' | 'seq'> & Readonly<{ effectId: string; }>,
    observer: ALOrderingObserver
): ALInboundDeliveryPredecessor | undefined {
    if (observer !== 'addressed') {
        return undefined;
    }
    if (entry === undefined) {
        return { kind: 'effect' };
    }
    return AL_SESSION_UNFINISHED_STATUSES.has(entry.status)
        ? { kind: 'unfinished', trackKey: slot.trackKey, seq: slot.seq, effectId: slot.effectId }
        : undefined;
}
