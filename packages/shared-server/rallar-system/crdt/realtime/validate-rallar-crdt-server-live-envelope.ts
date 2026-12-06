import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';
import { RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES } from './rallar-crdt-server-contracts.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    byteLengthOfRallarCrdtJson,
    selectRallarCrdtDocumentTypePolicy,
    validateRallarCrdtSyncRequestEnvelope,
    validateRallarCrdtSyncResponseEnvelope,
    validateRallarCrdtUpdateEnvelope,
    type RallarCrdtDocumentRef,
    type RallarCrdtValidationIssue,
    type RallarCrdtValidationOptions,
    type RallarCrdtValidationResult
} from '@shared/crdt/mod.ts';

import type {
    RallarCrdtServerEnvelopeKind,
    RallarCrdtServerLiveValidationContext,
    RallarCrdtServerTopicBridgeOptions,
    RallarCrdtServerTopicScope
} from './rallar-crdt-server-contracts.ts';
import {
    validateRallarCrdtCatchUpRequestEnvelope,
    validateRallarCrdtCatchUpResponseEnvelope
} from './validate-rallar-crdt-catch-up-envelope.ts';

export interface ValidateRallarCrdtServerLiveEnvelopeInput {
    readonly kind: RallarCrdtServerEnvelopeKind;
    readonly topicScope: RallarCrdtServerTopicScope;
    readonly value: JsonWireValue | undefined;
    readonly context: RallarCrdtServerLiveValidationContext;
    readonly options?: RallarCrdtServerTopicBridgeOptions;
}

export function validateRallarCrdtServerLiveEnvelope(
    input: ValidateRallarCrdtServerLiveEnvelopeInput
): RallarCrdtValidationResult {
    const options = input.options ?? {};
    const base = validateEnvelopeByKind(input.kind, input.value, toSharedValidationOptions(options));
    const issues = [...base.issues];

    if (input.kind === 'update' && !options.mutationIngress) {
        issues.push({
            path: '$',
            code: 'mutation-ingress-required',
            message: 'CRDT updates require durable mutation ingress.'
        });
    }

    // Each kind's successful wire validation proves the presence and shape of the document reference.
    if (base.valid) {
        const document = (input.value as { document: RallarCrdtDocumentRef }).document;
        if (input.kind === 'update' && options.policies?.length) {
            const limit = selectRallarCrdtDocumentTypePolicy(document, options.policies)?.quota?.maxUpdateBytes ??
                options.maxUpdateBytes ?? RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES;
            if (byteLengthOfRallarCrdtJson(input.value) > limit) {
                issues.push({ path: '$', code: 'update-too-large', message: 'Update exceeds the document transport limit.' });
            }
        }
        issues.push(...validateLiveDocumentScope({ document, topicScope: input.topicScope, context: input.context, options }));
    }
    if (input.value && typeof input.value === 'object') validateKnownBinaryJsonShapesAt(input.value, '$', issues);

    return {
        valid: issues.length === 0,
        issues
    };
}

interface ValidateLiveDocumentScopeInput {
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
        input.options.mutationIngress
    ) {
        return issues;
    }

    if (input.document.scope === 'principal') {
        issues.push({
            path: '$.document.scope',
            code: 'unsupported-live-document-scope',
            message: 'app.crdt principal live messages require durable AppInbox mutation ingress.'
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

function validateEnvelopeByKind(
    kind: RallarCrdtServerEnvelopeKind,
    value: JsonWireValue | undefined,
    options: RallarCrdtValidationOptions
): RallarCrdtValidationResult {
    switch (kind) {
        case 'update':
            return validateRallarCrdtUpdateEnvelope(value, '$', options);
        case 'sync-request':
            return validateRallarCrdtSyncRequestEnvelope(value, '$', options);
        case 'sync-response':
            return validateRallarCrdtSyncResponseEnvelope(value, '$', options);
        case 'catch-up-request':
            return validateRallarCrdtCatchUpRequestEnvelope(value, '$', options);
        case 'catch-up-response':
            return validateRallarCrdtCatchUpResponseEnvelope(value, '$', options);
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
