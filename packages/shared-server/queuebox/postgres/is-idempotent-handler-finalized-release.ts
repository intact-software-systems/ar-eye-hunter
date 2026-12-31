import { EnqueuedType } from '@shared/api/api-config.ts';
import {
    hasSameGroupPresenceSummaryImmutableEntry,
    isCanonicalGroupPresenceSummaryEntry
} from '@shared/queuebox/GroupPresenceSummaryEntryContract.ts';
import {
    isIdempotentRemoteDeliveryRequeue,
    type HandlerFinalizedReleaseObservation,
    type ResourceInboxReleaseDisposition
} from '@shared/queuebox/queue-box-types.ts';
import {
    EntityStatus,
    isExpiredResourceEntry,
    isKeysEqual,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';
import { isCanonicalRtcTopologyWorkEntry } from '@shared/queuebox/rtc-topology-work-entry-contract.ts';

import {
    COALESCED_APP_OUTBOX_WORK_FIELD,
    tryReadCoalescedAppOutboxWorkEnvelope
} from '../../rallar-system/app-outbox/coalesced-app-outbox-work-envelope.ts';

/**
 * What `PSqlQueueBox` accepts of a release it finds already settled: besides its remote delivery's requeue, an
 * APP_OUTBOX row that its handler finalized. No page and no ALM store holds APP_OUTBOX rows.
 */
export function isIdempotentHandlerFinalizedRelease(input: HandlerFinalizedReleaseObservation): boolean {
    const { current, reserved, disposition, observedAt } = input;
    try {
        if (isCoalescedRevivalAfterHandlerFinalization(current, reserved, disposition)) {
            return true;
        }
        if (isIdempotentRemoteDeliveryRequeue(input)) {
            return true;
        }
        const commonFinalization = disposition.status === EntityStatus.COMPLETED &&
            disposition.delayMs === null &&
            reserved.status === EntityStatus.RESERVED &&
            current.typeId === reserved.typeId &&
            current.status === EntityStatus.COMPLETED &&
            isKeysEqual(current.key, reserved.key) &&
            current.dequeueAudit.attempts === reserved.dequeueAudit.attempts &&
            !isExpiredResourceEntry(current, observedAt);
        if (!commonFinalization) {
            return false;
        }

        if (
            reserved.typeId !== EnqueuedType.APP_OUTBOX ||
            current.resource !== reserved.resource
        ) {
            return false;
        }

        if (
            isCanonicalGroupPresenceSummaryEntry(reserved) &&
            isCanonicalGroupPresenceSummaryEntry(current)
        ) {
            return hasSameGroupPresenceSummaryImmutableEntry(current, reserved);
        }

        return isCanonicalRtcTopologyWorkEntry(reserved) &&
            isCanonicalRtcTopologyWorkEntry(current);
    }
    catch {
        return false;
    }
}

/**
 * A coalesced APP_OUTBOX row may be revived in place after a handler finalized
 * the reserved work: the revival compare-and-set matches only terminal
 * statuses, so a same-key row whose coalesced generation advanced past the
 * reserved entry's with a reset dequeue lifecycle proves the reservation was
 * finalized first and then legitimately superseded. Releasing that
 * reservation as completed is idempotent, not a lost reservation.
 */
function isCoalescedRevivalAfterHandlerFinalization(
    current: ResourceEntry,
    reserved: ResourceEntry,
    disposition: ResourceInboxReleaseDisposition
): boolean {
    if (
        disposition.status !== EntityStatus.COMPLETED ||
        disposition.delayMs !== null ||
        reserved.status !== EntityStatus.RESERVED ||
        reserved.typeId !== EnqueuedType.APP_OUTBOX ||
        current.typeId !== EnqueuedType.APP_OUTBOX ||
        !isKeysEqual(current.key, reserved.key) ||
        (current.status !== EntityStatus.NEW &&
            current.status !== EntityStatus.RETRY) ||
        current.dequeueAudit.attempts !== 0
    ) {
        return false;
    }
    const reservedWork = tryReadCoalescedAppOutboxWorkEnvelope(reserved);
    const currentWork = tryReadCoalescedAppOutboxWorkEnvelope(current);
    return reservedWork !== undefined &&
        currentWork !== undefined &&
        currentWork.data[COALESCED_APP_OUTBOX_WORK_FIELD].generation >
            reservedWork.data[COALESCED_APP_OUTBOX_WORK_FIELD].generation;
}
