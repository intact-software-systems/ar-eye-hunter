import { Temporal } from '@js-temporal/polyfill';
import { AL_MESSAGE_ENVELOPE_VERSION, newALRoute } from '@shared/al-contracts/al-contract.ts';
import { toAppQueueCreatedBy, toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import { EntityStatus, NEVER_EXPIRE_TS, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { validateAppInboxCommandIdentity } from '../../app-inbox/app-inbox-command-identity.ts';
import { AppInboxType, type AppInboxEnqueue } from '../../app-inbox/app-inbox-contracts.ts';
import { toStorableAppInboxMessage } from '../../app-inbox/app-inbox-queue-entry.ts';
import { encodeAppInboxCommand } from '../../app-inbox/app-inbox-registration-codecs.ts';
import type { AuthMutationIntent } from '../mutation/auth-mutation-contracts.ts';
import { decodeAuthMutationIntent } from '../mutation/decode-auth-mutation-intent.ts';
import { toAuthAppInboxType, toAuthIntentContextId, toAuthIntentSenderId } from './auth-app-inbox-routing.ts';

export interface AuthInboxEntryFacts {
    readonly observedAtMs: number;
    readonly messageId: string;
    readonly traceId: string;
}

export function toAuthInboxEntry(enqueue: AppInboxEnqueue, facts: AuthInboxEntryFacts): ResourceEntry {
    if (!enqueue.topicId || !enqueue.contextId || !enqueue.resourceId) {
        throw new TypeError('Auth AppInbox queue identity is incomplete');
    }
    const key = toAppQueueKey({
        topicId: enqueue.topicId,
        contextId: enqueue.contextId,
        resourceId: enqueue.resourceId
    });
    const createdBy = toAppQueueCreatedBy('auth-fact-reservation');
    const message = toStorableAppInboxMessage({
        id: {
            v: AL_MESSAGE_ENVELOPE_VERSION,
            msgId: facts.messageId,
            ts: facts.observedAtMs,
            senderId: createdBy,
            traceId: facts.traceId
        },
        route: newALRoute(key.topicId, key.contextId, key.resourceId),
        payload: { typeId: enqueue.type, contentType: 'application/json', resource: JSON.stringify(enqueue) },
        audit: { createdBy, createdTs: facts.observedAtMs }
    });
    const createdTs = Temporal.Instant.fromEpochMilliseconds(facts.observedAtMs).toZonedDateTimeISO('UTC')
        .toPlainDateTime();
    return {
        key,
        resource: JSON.stringify(message),
        typeId: 'APP_INBOX',
        audit: { date: createdTs.toPlainTime(), createdBy, createdTs, expiryTs: NEVER_EXPIRE_TS },
        status: EntityStatus.NEW,
        dequeueAudit: { attempts: 0 },
        db: undefined
    };
}

export function toAuthIntentEnqueue(intent: AuthMutationIntent): AppInboxEnqueue {
    return {
        type: toAuthAppInboxType(intent),
        topicId: toAuthAppInboxType(intent),
        resourceId: intent.requestId,
        contextId: toAuthIntentContextId(intent),
        senderId: toAuthIntentSenderId(intent),
        data: encodeAppInboxCommand(intent, 'Auth AppInbox command')
    };
}

/** The intent of a stored row, or null when the row is not that operation's own. */
export function readAuthReplayIntent(
    entry: ResourceEntry,
    operation: AppInboxType
): AuthMutationIntent | null {
    const validation = validateAppInboxCommandIdentity(entry);
    if (!validation.valid || validation.identity.operation !== operation) {
        return null;
    }
    try {
        const intent = decodeAuthMutationIntent(validation.command.data);
        const expectedKey = toAppQueueKey({
            topicId: toAuthAppInboxType(intent),
            resourceId: intent.requestId,
            contextId: toAuthIntentContextId(intent)
        });
        return expectedKey.topicId === entry.key.topicId &&
                expectedKey.resourceId === entry.key.resourceId &&
                expectedKey.contextId === entry.key.contextId
            ? intent
            : null;
    }
    catch {
        return null;
    }
}
