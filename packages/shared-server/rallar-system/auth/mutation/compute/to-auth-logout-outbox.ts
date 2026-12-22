import { Temporal } from '@js-temporal/polyfill';
import { AL_MESSAGE_ENVELOPE_VERSION } from '@shared/al-contracts/al-contract.ts';
import { AL_SESSION_INVALIDATION_CLOSE } from '@shared/alm/outbound/admission/al-session-invalidation-authority.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { toAppQueueCreatedBy } from '@shared/queuebox/AppQueueIdentity.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import type { AuthMutationFacts, LogoutAuthSessionCommand } from '../auth-mutation-contracts.ts';

export function toAuthLogoutOutbox(
    command: LogoutAuthSessionCommand,
    facts: Pick<AuthMutationFacts, 'serviceId' | 'traceId'>
): ResourceEntry {
    const { serviceId, traceId } = facts;
    const message = {
        id: {
            v: AL_MESSAGE_ENVELOPE_VERSION,
            msgId: `auth-logout:${command.requestId}`,
            ts: command.capturedAtEpochMs,
            senderId: serviceId,
            traceId
        },
        route: {
            topicId: 'auth.session.logout',
            resourceId: command.requestId,
            contextId: command.expected.sessionId
        },
        targets: { mode: 'unicast', toPeerId: command.expected.sessionId },
        constraints: { expiresAtMs: command.expected.expiresAtEpochMs },
        payload: {
            typeId: 'auth.session.logout.v1',
            contentType: 'application/json',
            resource: JSON.stringify({
                sessionId: command.expected.sessionId,
                closeCode: AL_SESSION_INVALIDATION_CLOSE.code,
                reason: AL_SESSION_INVALIDATION_CLOSE.reason
            })
        },
        audit: { createdBy: serviceId, createdTs: command.capturedAtEpochMs }
    } as const;
    const createdTs = Temporal.Instant.fromEpochMilliseconds(command.capturedAtEpochMs)
        .toZonedDateTimeISO('UTC')
        .toPlainDateTime();
    return {
        key: message.route,
        resource: JSON.stringify(message),
        typeId: EnqueuedType.WS_OUTBOX,
        status: EntityStatus.NEW,
        audit: {
            date: createdTs.toPlainTime(),
            createdBy: toAppQueueCreatedBy(serviceId),
            createdTs,
            expiryTs: Temporal.Instant.fromEpochMilliseconds(command.expected.expiresAtEpochMs)
        },
        dequeueAudit: { attempts: 0 }
    };
}
