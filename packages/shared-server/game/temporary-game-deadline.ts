import { requireEpoch, requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import { toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import type { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import type { RallarServerAppInbox } from '../rallar-server/rallar-server-app-inbox.ts';
import type { AppInboxMessageContext } from '../rallar-system/app-inbox/app-inbox-contracts.ts';
import type { AppOutboxInsert } from '../rallar-system/app-outbox/app-outbox-insert.ts';
import { computeAppOutboxSignal } from '../rallar-system/app-outbox/compute-app-outbox-signal.ts';
import { computeSha256CanonicalJson } from '../rallar-system/protocol/compute-sha256-canonical-json.ts';

export interface TemporaryGameDeadline {
    readonly groupId: string;
    readonly occurrence: string;
    readonly due: number;
}

interface ClockRegistration {
    readonly applicationId: string;
    readonly appInbox: RallarServerAppInbox;
    readonly outbox: OutboxQueueReader;
    readonly now: () => number;
    readonly close: (deadline: TemporaryGameDeadline, context: AppInboxMessageContext<boolean>) => Promise<boolean>;
}

interface ClockSignal {
    readonly applicationId: string;
    readonly traceId: string;
    readonly now: number;
    readonly deadline: TemporaryGameDeadline;
}

export function computeTemporaryGameDeadline({ applicationId, traceId, now, deadline }: ClockSignal): AppOutboxInsert {
    const topicId = 'app:' + applicationId + ':deadline';
    return computeAppOutboxSignal({
        topicId,
        typeId: topicId,
        contextId: deadline.groupId,
        resourceId: computeSha256CanonicalJson({ ...deadline }),
        resource: JSON.stringify(deadline),
        createdAtEpochMs: now,
        dueAtEpochMs: deadline.due,
        expiresAtEpochMs: deadline.due + 86400000,
        serviceId: applicationId,
        traceId
    });
}

export function registerTemporaryGameDeadline({ applicationId, appInbox, outbox, now, close }: ClockRegistration) {
    const topicId = `app:${applicationId}:deadline` as const;
    const operation = appInbox.register<TemporaryGameDeadline, boolean>({
        type: topicId,
        encodeEnvelope: (deadline) => ({ data: { ...deadline } }),
        decodeEnvelope: ({ data }) => decodeDeadline(data),
        toBinding: (deadline) => ({
            contextId: deadline.groupId,
            resourceId: computeSha256CanonicalJson({ ...deadline })
        }),
        toLogicalCommand: (deadline) => ({ ...deadline }),
        materialize: (deadline) => deadline,
        encodeResult: (result) => result,
        decodeResult: (value) => {
            if (typeof value !== 'boolean') {
                throw new TypeError('Invalid deadline disposition');
            }
            return value;
        },
        writeQueuedCommand: close
    });
    outbox.onOutboxMessageDo(topicId, {
        async onMessage(message) {
            const command = decodeDeadline(JSON.parse(message.payload.resource));
            const key = toAppQueueKey({
                topicId,
                contextId: command.groupId,
                resourceId: computeSha256CanonicalJson({ ...command })
            });
            if (
                message.route.topicId !== topicId || message.payload.typeId !== topicId ||
                key.contextId !== message.route.contextId ||
                key.resourceId !== message.route.resourceId || now() < command.due
            ) {
                throw new TypeError('Invalid or early game deadline');
            }
            const result = await operation.enqueue({ command, traceId: message.id.traceId });
            if (result.left) {
                throw new Error(result.left.message);
            }
        }
    }, [topicId]);
}

function decodeDeadline(value: unknown): TemporaryGameDeadline {
    const record = requireRecord(value, 'Deadline');
    requireExactKeys(record, ['groupId', 'occurrence', 'due'], 'Deadline');
    const { groupId, occurrence, due } = record;
    requireString(groupId, 'Room');
    requireString(occurrence, 'Occurrence');
    requireEpoch(due, 'Deadline');
    return { groupId, occurrence, due };
}
