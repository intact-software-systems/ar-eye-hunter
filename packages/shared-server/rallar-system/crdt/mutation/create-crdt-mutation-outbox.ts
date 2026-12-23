import { Temporal } from '@js-temporal/polyfill';

import { AL_MESSAGE_ENVELOPE_VERSION, type ALTargets } from '@shared/al-contracts/al-contract.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { DEFAULT_STATE_WORKSPACE_ID } from '@shared/api/state-types.ts';
import {
    RALLAR_CRDT_APPEND_RESPONSE_TYPE_ID,
    RALLAR_CRDT_PROTOCOL_VERSION,
    RALLAR_CRDT_UPDATE_TYPE_ID,
    type RallarCrdtAppendResult,
    type RallarCrdtAuditEvent
} from '@shared/crdt/mod.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import {
    DEFAULT_RESOURCE_INBOX_RETRY_HORIZON_MS,
    RESOURCE_INBOX_RETRY_EXPIRY_MARGIN_MS
} from '@shared/queuebox/ResourceInboxRetryPolicy.ts';

import { toAppQueueCreatedBy, toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import { decodeJsonWireValue, type JsonWireValue } from '../../protocol/json-wire-identity.ts';
import type { CrdtAppendCommand } from './crdt-mutation-contracts.ts';

interface AppendOutboxInput {
    readonly command: CrdtAppendCommand;
    readonly response: RallarCrdtAppendResult;
    readonly serviceId: string;
    readonly fanout: boolean;
    readonly traceId: string;
}

interface WsOutboxInput {
    readonly command: CrdtAppendCommand;
    readonly serviceId: string;
    readonly effect: 'reply' | 'fanout';
    readonly typeId: string;
    readonly payload: JsonWireValue;
    readonly traceId: string;
}

interface ResourceEntryInput {
    readonly message: { readonly route: ResourceEntry['key']; };
    readonly typeId: EnqueuedType;
    readonly created: number;
    readonly expiry: number;
    readonly serviceId: string;
}

export function toAppendOutbox(input: AppendOutboxInput): readonly ResourceEntry[] {
    const { command, response, serviceId, fanout, traceId } = input;
    const reply = toWsOutbox({
        command,
        serviceId,
        traceId,
        effect: 'reply',
        typeId: RALLAR_CRDT_APPEND_RESPONSE_TYPE_ID,
        payload: decodeJsonWireValue(
            {
                protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
                requestId: command.update.updateId,
                document: command.document,
                acceptedAtEpochMs: command.capturedAtEpochMs,
                results: [response]
            },
            'CRDT append response outbox payload'
        )
    });
    return fanout
        ? [
            reply,
            toWsOutbox({
                command,
                serviceId,
                traceId,
                effect: 'fanout',
                typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
                payload: decodeJsonWireValue(command.update, 'CRDT update outbox payload')
            })
        ]
        : [reply];
}

export const CRDT_AUDIT_APP_OUTBOX_TYPE = 'CRDT_AUDIT_RECORD';
export const CRDT_AUDIT_APP_OUTBOX_TOPIC = 'rallar.crdt.audit';

export interface CrdtAuditOutboxInput {
    readonly event: RallarCrdtAuditEvent;
    readonly command:
        | CrdtAppendCommand
        | Readonly<{
            commandId: string;
            capturedAtEpochMs: number;
            expireAtEpochMs: number;
            documentKey: string;
        }>;
    readonly serviceId: string;
    readonly traceId: string;
}

export function toCrdtAuditOutbox(input: CrdtAuditOutboxInput): ResourceEntry {
    const { event, command, serviceId, traceId } = input;
    const auditExpireAtEpochMs = Math.max(
        command.expireAtEpochMs,
        command.capturedAtEpochMs +
            DEFAULT_RESOURCE_INBOX_RETRY_HORIZON_MS +
            RESOURCE_INBOX_RETRY_EXPIRY_MARGIN_MS
    );
    const route = toAppQueueKey({
        topicId: CRDT_AUDIT_APP_OUTBOX_TOPIC,
        resourceId: command.commandId,
        contextId: command.documentKey
    });
    const message = {
        id: {
            v: AL_MESSAGE_ENVELOPE_VERSION,
            msgId: command.commandId,
            ts: command.capturedAtEpochMs,
            senderId: serviceId,
            traceId
        },
        route,
        targets: { mode: 'broadcast' as const, scope: 'all' as const },
        constraints: { expiresAtMs: auditExpireAtEpochMs },
        payload: {
            typeId: CRDT_AUDIT_APP_OUTBOX_TYPE,
            contentType: 'application/json',
            resource: JSON.stringify(decodeJsonWireValue(event, 'CRDT audit outbox payload'))
        },
        audit: { createdBy: serviceId, createdTs: command.capturedAtEpochMs }
    };
    return toResourceEntry({
        message,
        typeId: EnqueuedType.APP_OUTBOX,
        created: command.capturedAtEpochMs,
        expiry: auditExpireAtEpochMs,
        serviceId
    });
}

function toWsOutbox(input: WsOutboxInput): ResourceEntry {
    const { command, serviceId, effect, typeId, payload, traceId } = input;
    const effectId = effect === 'reply' ? command.deliveryId : command.commandId;
    const message = {
        id: {
            v: AL_MESSAGE_ENVELOPE_VERSION,
            msgId: `crdt:${effectId}:${effect}`,
            ts: command.capturedAtEpochMs,
            senderId: serviceId,
            traceId
        },
        route: {
            topicId: command.responseAudience.topicId,
            resourceId: `crdt:${effectId}:${effect}`,
            contextId: command.responseAudience.contextId
        },
        targets: toTargets(command, effect),
        constraints: { expiresAtMs: command.expireAtEpochMs },
        payload: { typeId, contentType: 'application/json', resource: JSON.stringify(payload) },
        audit: { createdBy: serviceId, createdTs: command.capturedAtEpochMs }
    };
    return toResourceEntry({
        message,
        typeId: EnqueuedType.WS_OUTBOX,
        created: command.capturedAtEpochMs,
        expiry: command.expireAtEpochMs,
        serviceId
    });
}

function toTargets(command: CrdtAppendCommand, effect: 'reply' | 'fanout'): ALTargets {
    if (effect === 'reply') {
        return { mode: 'unicast' as const, toPeerId: command.responseAudience.senderSessionId };
    }
    if (command.responseAudience.kind === 'principal') {
        return {
            mode: 'broadcast' as const,
            scope: 'principal' as const,
            principalRef: {
                applicationId: command.document.applicationId,
                workspaceId: command.document.workspaceId ?? DEFAULT_STATE_WORKSPACE_ID,
                principalId: command.responseAudience.contextId
            },
            exceptPeerIds: [command.responseAudience.senderSessionId]
        };
    }
    if (command.responseAudience.kind === 'room' && command.document.roomRef) {
        return {
            mode: 'broadcast' as const,
            scope: 'room' as const,
            groupRef: command.document.roomRef,
            exceptPeerIds: [command.responseAudience.senderSessionId]
        };
    }
    return {
        mode: 'broadcast' as const,
        scope: 'world' as const,
        exceptPeerIds: [command.responseAudience.senderSessionId]
    };
}

function toResourceEntry(input: ResourceEntryInput): ResourceEntry {
    const { message, typeId, created, expiry, serviceId } = input;
    const createdTs = Temporal.Instant.fromEpochMilliseconds(created)
        .toZonedDateTimeISO('UTC')
        .toPlainDateTime();
    return {
        key: message.route,
        resource: JSON.stringify(message),
        typeId,
        status: EntityStatus.NEW,
        audit: {
            date: createdTs.toPlainTime(),
            createdBy: toAppQueueCreatedBy(serviceId),
            createdTs,
            expiryTs: Temporal.Instant.fromEpochMilliseconds(expiry)
        },
        dequeueAudit: { attempts: 0 }
    };
}
