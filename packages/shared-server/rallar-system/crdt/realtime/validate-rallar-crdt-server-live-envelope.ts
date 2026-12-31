import type { GroupRef } from '@shared/api/group-types.ts';
import {
    byteLengthOfRallarCrdtJson,
    decodeRallarCrdtSyncRequestEnvelope,
    decodeRallarCrdtSyncResponseEnvelope,
    decodeRallarCrdtUpdateEnvelope,
    type RallarCrdtDocumentRef,
    type RallarCrdtValidationIssue,
    type RallarCrdtValidationOptions,
    type RallarCrdtValidationResult
} from '@shared/crdt/mod.ts';
import type { Either } from '@shared/resilience/Either.ts';

import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';
import {
    decodeRallarCrdtCatchUpRequestEnvelope,
    decodeRallarCrdtCatchUpResponseEnvelope
} from './decode-rallar-crdt-catch-up-envelope.ts';
import {
    toRallarCrdtServerMaxUpdateBytes,
    type RallarCrdtServerEnvelopeKind,
    type RallarCrdtServerLiveValidationContext,
    type RallarCrdtServerTopicBridgeOptions,
    type RallarCrdtServerTopicScope
} from './rallar-crdt-server-contracts.ts';

export interface ValidateRallarCrdtServerLiveEnvelopeInput {
    readonly kind: RallarCrdtServerEnvelopeKind;
    readonly topicScope: RallarCrdtServerTopicScope;
    readonly value: JsonWireValue;
    readonly context: RallarCrdtServerLiveValidationContext;
    readonly options?: RallarCrdtServerTopicBridgeOptions;
}

export function validateRallarCrdtServerLiveEnvelope(
    input: ValidateRallarCrdtServerLiveEnvelopeInput
): RallarCrdtValidationResult {
    const options = input.options ?? {};
    const envelope = decodeEnvelopeByKind(input.kind, input.value, toSharedValidationOptions(options));
    const issues = [...(envelope.left ?? [])];

    if (input.kind === 'update' && !options.mutationIngress) {
        issues.push({
            path: '$',
            code: 'mutation-ingress-required',
            message: 'CRDT updates require durable mutation ingress.'
        });
    }

    if (envelope.right !== undefined) {
        if (input.kind === 'update') {
            issues.push(...validateStoredUpdateBytes(input.value, toRallarCrdtServerMaxUpdateBytes(options)));
        }
        issues.push(
            ...validateLiveDocumentScope({
                kind: input.kind,
                document: envelope.right.document,
                topicScope: input.topicScope,
                context: input.context,
                options
            })
        );
    }

    issues.push(...validateKnownBinaryJsonShapes(input.value));

    return {
        valid: issues.length === 0,
        issues
    };
}

/** The store and every catch-up answer hold the whole update as the server writes it, so that is what is measured. */
function validateStoredUpdateBytes(
    update: JsonWireValue,
    maxUpdateBytes: number
): readonly RallarCrdtValidationIssue[] {
    return byteLengthOfRallarCrdtJson(update) > maxUpdateBytes
        ? [{ path: '$', code: 'update-too-large', message: `CRDT update exceeds ${maxUpdateBytes} bytes as stored.` }]
        : [];
}

interface ValidateLiveDocumentScopeInput {
    readonly kind: RallarCrdtServerEnvelopeKind;
    readonly document: RallarCrdtDocumentRef;
    readonly topicScope: RallarCrdtServerTopicScope;
    readonly context: RallarCrdtServerLiveValidationContext;
    readonly options: RallarCrdtServerTopicBridgeOptions;
}

function validateLiveDocumentScope(
    input: ValidateLiveDocumentScopeInput
): readonly RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [];

    if (input.topicScope === 'room') {
        return validateRoomDocumentScope(input.document, input.context);
    }

    if (input.document.scope === 'app' && input.options.allowAppDocuments === true) {
        return issues;
    }

    if (
        input.document.scope === 'principal' &&
        input.options.allowPrincipalDocuments === true &&
        input.options.mutationIngress &&
        (input.kind === 'update' || (input.options.authorizeDocument && input.options.readSenderPrincipalId))
    ) {
        return issues;
    }

    if (input.document.scope === 'principal') {
        issues.push({
            path: '$.document.scope',
            code: 'unsupported-live-document-scope',
            message:
                'app.crdt principal live messages require durable AppInbox mutation ingress, and peer frames also authorizeDocument and readSenderPrincipalId.'
        });
        return issues;
    }

    if (input.document.scope !== 'app' || input.options.allowAppDocuments !== true) {
        issues.push({
            path: '$.document.scope',
            code: 'unsupported-live-document-scope',
            message: 'app.crdt live messages only support explicitly enabled app-scoped documents.'
        });
    }

    return issues;
}

function validateRoomDocumentScope(
    document: RallarCrdtDocumentRef,
    context: RallarCrdtServerLiveValidationContext
): readonly RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [];
    if (document.scope !== 'room') {
        issues.push({
            path: '$.document.scope',
            code: 'unsupported-live-document-scope',
            message: 'room.crdt only supports room-scoped CRDT documents.'
        });
        return issues;
    }

    if (!context.roomRef) {
        issues.push({
            path: '$.document.roomRef',
            code: 'missing-message-room-ref',
            message: 'Room CRDT live messages must carry a scoped AL target groupRef.'
        });
        return issues;
    }

    if (!document.roomRef) {
        issues.push({
            path: '$.document.roomRef',
            code: 'missing-room-ref',
            message: 'Room-scoped CRDT documents require roomRef.'
        });
        return issues;
    }

    if (!sameGroupRef(document.roomRef, context.roomRef)) {
        issues.push({
            path: '$.document.roomRef',
            code: 'message-room-ref-mismatch',
            message: 'CRDT document roomRef must match the AL message target groupRef.'
        });
    }

    if (context.roomId !== undefined && context.roomId !== document.roomRef.groupId) {
        issues.push({
            path: '$.document.roomRef.groupId',
            code: 'message-room-id-mismatch',
            message: 'CRDT document room groupId must match the AL message room context.'
        });
    }

    return issues;
}

function decodeEnvelopeByKind(
    kind: RallarCrdtServerEnvelopeKind,
    value: JsonWireValue,
    options: RallarCrdtValidationOptions
): Either<readonly RallarCrdtValidationIssue[], Readonly<{ document: RallarCrdtDocumentRef; }>> {
    switch (kind) {
        case 'update':
            return decodeRallarCrdtUpdateEnvelope(value, '$', options);
        case 'sync-request':
            return decodeRallarCrdtSyncRequestEnvelope(value, '$', options);
        case 'sync-response':
            return decodeRallarCrdtSyncResponseEnvelope(value, '$', options);
        case 'catch-up-request':
            return decodeRallarCrdtCatchUpRequestEnvelope(value, '$', options);
        case 'catch-up-response':
            return decodeRallarCrdtCatchUpResponseEnvelope(value, '$', options);
    }
}

function toSharedValidationOptions(
    options: RallarCrdtServerTopicBridgeOptions
): RallarCrdtValidationOptions {
    return {
        ...options.validation,
        ...(options.allowedDocumentTypes ? { allowedDocumentTypes: options.allowedDocumentTypes } : {}),
        ...(options.allowedSchemaVersions
            ? { allowedSchemaVersions: options.allowedSchemaVersions }
            : {}),
        ...(options.allowedOperationKinds
            ? { allowedOperationKinds: options.allowedOperationKinds }
            : {}),
        maxPayloadBytes: options.maxUpdateBytes ?? options.validation?.maxPayloadBytes
    };
}

function validateKnownBinaryJsonShapes(value: JsonWireValue): readonly RallarCrdtValidationIssue[] {
    const issues: RallarCrdtValidationIssue[] = [];
    if (value && typeof value === 'object') {
        validateKnownBinaryJsonShapesAt(value, '$', issues);
    }
    return issues;
}

function validateKnownBinaryJsonShapesAt(
    value: object,
    path: string,
    issues: RallarCrdtValidationIssue[]
): void {
    if (Array.isArray(value)) {
        value.forEach((entry, index) => {
            if (entry && typeof entry === 'object') {
                validateKnownBinaryJsonShapesAt(entry, `${path}[${index}]`, issues);
            }
        });
        return;
    }

    const type = Reflect.get(value, 'type');
    const data = Reflect.get(value, 'data');
    if (type === 'Buffer' && Array.isArray(data) && data.every((entry) => Number.isInteger(entry))) {
        issues.push({
            path,
            code: 'raw-binary-payload',
            message: 'CRDT live payloads must not include raw Buffer/Blob-like values.'
        });
        return;
    }

    Object.keys(value).forEach((key) => {
        const entry = Reflect.get(value, key);
        if (entry && typeof entry === 'object') {
            validateKnownBinaryJsonShapesAt(entry, `${path}.${key}`, issues);
        }
    });
}

function sameGroupRef(left: GroupRef, right: GroupRef): boolean {
    return (
        left.applicationId === right.applicationId &&
        left.workspaceId === right.workspaceId &&
        left.groupId === right.groupId
    );
}
