import {
    EntityStatus,
    NOT_COMPLETED_RETRYABLE_STATUSES,
    type ResourceEntry
} from '../../../queuebox/ResourceEntry.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import type { ALInboundDeliveryPredecessor } from '../al-inbound-durable-effect-store.ts';
import type { ALInboundOrderedDeliverySnapshot } from '../al-inbound-ordering-validation.ts';

/** The ends of a delivery row no attempt follows: the attempts ran out, or one ended unretryable. */
const AL_SESSION_UNFINISHED_STATUSES: ReadonlySet<EntityStatus> = new Set([
    EntityStatus.FAILED,
    EntityStatus.NON_RETRYABLE
]);

/** A row whose status leaves the answer to its owner: the slot it names must be the one that row delivers. */
export interface ALInboundRowOwnerCheck {
    readonly kind: 'owner-check';
    readonly entry: ResourceEntry;
}

/**
 * What the delivery after a slot waits on, where the status of the row the slot names decides it alone. A session
 * cannot tell why a delivery ended for good, nor whether its app received the copy, so a row `FAILED` or
 * `NON_RETRYABLE` is `unfinished`, its copy told in its place, as when the tab that held its last attempt died; and a
 * row gone while its slot lives is waited on, as the look tells the copy once its slot ends. The WS server answers
 * either `resync-required`, as it does any row that ended other than completed. A row that may still run, or that
 * completed, is answered by its owner (`owner-check`).
 */
export function resolveALInboundRowPredecessor(
    entry: ResourceEntry | undefined,
    slot: Pick<ALInboundOrderedDeliverySnapshot, 'trackKey' | 'seq'> & Readonly<{ effectId: string; }>,
    observer: ALOrderingObserver
): ALInboundDeliveryPredecessor | ALInboundRowOwnerCheck {
    const addressed = observer === 'addressed';
    if (entry === undefined) {
        return { kind: addressed ? 'effect' : 'resync-required' };
    }
    if (addressed && AL_SESSION_UNFINISHED_STATUSES.has(entry.status)) {
        return { kind: 'unfinished', trackKey: slot.trackKey, seq: slot.seq, effectId: slot.effectId };
    }
    return NOT_COMPLETED_RETRYABLE_STATUSES.has(entry.status) || entry.status === EntityStatus.COMPLETED
        ? { kind: 'owner-check', entry }
        : { kind: 'resync-required' };
}
