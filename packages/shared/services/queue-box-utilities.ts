import { Temporal } from '@js-temporal/polyfill';

import type { ALMessage } from '../al-contracts/al-contract.ts';
import { resolveALMessageExpireAtMs } from '../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { toAppQueueCreatedBy } from '../queuebox/AppQueueIdentity.ts';
import { EntityStatus, NEVER_EXPIRE_TS, type ResourceEntry } from '../queuebox/ResourceEntry.ts';

export namespace QueueBoxUtilities {
    export type CreationClock = () => Temporal.Instant;
}

export class QueueBoxUtilities {
    /**
     * The creation time an entry stores, to the whole millisecond: the creation clock's finer digits are not monotonic,
     * so every store orders entries created in one millisecond by arrival.
     */
    static toEntryCreatedAt(createdAt: Temporal.Instant): Temporal.ZonedDateTime {
        return Temporal.Instant.fromEpochMilliseconds(createdAt.epochMilliseconds).toZonedDateTimeISO('UTC');
    }

    static toResourceEntryFromMsg(
        msg: ALMessage,
        typeId: string,
        createdAt: Temporal.Instant
    ): ResourceEntry {
        const expireAtMs = resolveALMessageExpireAtMs(msg);
        const expiryTs = expireAtMs !== undefined
            ? Temporal.Instant.fromEpochMilliseconds(expireAtMs)
            : NEVER_EXPIRE_TS;

        const createdAtUtc = QueueBoxUtilities.toEntryCreatedAt(createdAt);
        return {
            key: {
                topicId: msg.route.topicId,
                resourceId: msg.route.resourceId,
                contextId: msg.route.contextId
            },
            resource: JSON.stringify(msg),
            typeId: typeId,
            audit: {
                date: createdAtUtc.toPlainTime(),
                // The stored creator column is 16 characters wide; the message keeps its full audit.
                createdBy: toAppQueueCreatedBy(msg.audit?.createdBy ?? 'test'),
                createdTs: createdAtUtc.toPlainDateTime(),
                expiryTs
            },
            status: EntityStatus.NEW,
            dequeueAudit: {
                attempts: 0
            },
            db: undefined
        };
    }
}
