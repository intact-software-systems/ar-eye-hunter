import { describe, expect, it } from 'vitest';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import {
    decodeRallarCrdtDocumentRef,
    decodeRallarCrdtOperation,
    decodeRallarCrdtOperationBatch,
    decodeRallarCrdtSnapshotEnvelope,
    decodeRallarCrdtSyncRequestEnvelope,
    decodeRallarCrdtSyncResponseEnvelope,
    decodeRallarCrdtUpdateEnvelope,
    type RallarCrdtDocumentRef,
    type RallarCrdtOperationBatch,
    type RallarCrdtUpdateEnvelope,
    type RallarCrdtValidationIssue,
    type RallarCrdtValidationOptions
} from '@shared/crdt/mod.ts';
import type { Either } from '@shared/resilience/Either.ts';

type DecoderInput = ApiJsonValue | object | undefined;

const documentRef: RallarCrdtDocumentRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    scope: 'principal',
    documentType: 'checklist',
    documentId: 'document-1',
    principalId: 'principal-1'
};

const operationBatch: RallarCrdtOperationBatch = {
    kind: 'batch',
    operations: [{ kind: 'number.max', path: ['score'], value: 7 }]
};

const updateEnvelope: RallarCrdtUpdateEnvelope = {
    protocolVersion: 1,
    document: documentRef,
    updateId: 'update-1',
    replicaId: 'replica-1',
    lamport: 1,
    parents: [],
    schemaVersion: 1,
    operationVersion: 1,
    createdAtEpochMs: 1000,
    payload: { kind: 'batch', operations: [] }
};

interface DecoderCase {
    readonly name: string;
    readonly decode: (
        value: DecoderInput,
        path: string,
        options: RallarCrdtValidationOptions
    ) => Either<readonly RallarCrdtValidationIssue[], object>;
    readonly valid: object;
    readonly notAnObject: Readonly<{ code: string; message: string; }>;
}

const decoderCases: readonly DecoderCase[] = [
    {
        name: 'decodeRallarCrdtDocumentRef',
        decode: decodeRallarCrdtDocumentRef,
        valid: documentRef,
        notAnObject: { code: 'invalid-document-ref', message: 'CRDT document ref must be an object.' }
    },
    {
        name: 'decodeRallarCrdtOperation',
        decode: decodeRallarCrdtOperation,
        valid: { kind: 'register.set', path: ['title'], value: 'initial', policy: 'lww' },
        notAnObject: { code: 'invalid-operation', message: 'CRDT operation must be an object.' }
    },
    {
        name: 'decodeRallarCrdtOperationBatch',
        decode: decodeRallarCrdtOperationBatch,
        valid: operationBatch,
        notAnObject: { code: 'invalid-operation-batch', message: 'CRDT operation batch must be an object.' }
    },
    {
        name: 'decodeRallarCrdtUpdateEnvelope',
        decode: decodeRallarCrdtUpdateEnvelope,
        valid: updateEnvelope,
        notAnObject: { code: 'invalid-update-envelope', message: 'CRDT update envelope must be an object.' }
    },
    {
        name: 'decodeRallarCrdtSnapshotEnvelope',
        decode: decodeRallarCrdtSnapshotEnvelope,
        valid: {
            protocolVersion: 1,
            document: documentRef,
            snapshotId: 'snapshot-1',
            schemaVersion: 1,
            createdAtEpochMs: 2000,
            maxLamport: 0,
            includedUpdateIds: [],
            value: {},
            metadata: { updateCount: 0 }
        },
        notAnObject: { code: 'invalid-snapshot-envelope', message: 'CRDT snapshot envelope must be an object.' }
    },
    {
        name: 'decodeRallarCrdtSyncRequestEnvelope',
        decode: decodeRallarCrdtSyncRequestEnvelope,
        valid: {
            protocolVersion: 1,
            document: documentRef,
            requestId: 'sync-request-1',
            replicaId: 'replica-b',
            createdAtEpochMs: 1000,
            knownUpdateIds: [],
            missingUpdateIds: ['update-1'],
            maxUpdateCount: 100
        },
        notAnObject: { code: 'invalid-sync-request-envelope', message: 'CRDT sync request envelope must be an object.' }
    },
    {
        name: 'decodeRallarCrdtSyncResponseEnvelope',
        decode: decodeRallarCrdtSyncResponseEnvelope,
        valid: {
            protocolVersion: 1,
            document: documentRef,
            requestId: 'sync-request-1',
            responseId: 'sync-response-1',
            replicaId: 'replica-a',
            createdAtEpochMs: 1001,
            updates: [updateEnvelope],
            hasMore: false
        },
        notAnObject: { code: 'invalid-sync-response-envelope', message: 'CRDT sync response envelope must be an object.' }
    }
];

const notObjects: readonly DecoderInput[] = [undefined, null, 'text', 7, true, []];

describe.each(decoderCases)('$name', ({ decode, valid, notAnObject }) => {
    it.each(notObjects)('refuses %o with its own not-an-object issue at the given path', (value) => {
        const decoded = decode(value, '$.at', {});

        expect(decoded.right).toBeUndefined();
        expect(decoded.left).toEqual([{ path: '$.at', ...notAnObject }]);
    });

    it('returns the input value itself as its Right', () => {
        const decoded = decode(valid, '$', {});

        expect(decoded.left).toBeUndefined();
        expect(decoded.right).toBe(valid);
    });
});

describe('decodeRallarCrdtUpdateEnvelope payload limit', () => {
    it.each([
        {
            refusal: 'payload-too-large',
            update: updateEnvelope,
            maxPayloadBytes: 10,
            message: 'CRDT update payload exceeds 10 bytes.'
        },
        {
            refusal: 'payload-not-json',
            update: { ...updateEnvelope, payload: { ...updateEnvelope.payload, note: 10n } },
            maxPayloadBytes: 1000,
            message: 'Value is not CRDT JSON-compatible: CRDT JSON values must not contain bigint.'
        }
    ])('refuses $refusal at the payload path', ({ refusal, update, maxPayloadBytes, message }) => {
        const decoded = decodeRallarCrdtUpdateEnvelope(update, '$', { maxPayloadBytes });

        expect(decoded.right).toBeUndefined();
        expect(decoded.left).toEqual([{ path: '$.payload', code: refusal, message }]);
    });

    it('accepts a payload within the limit', () => {
        const decoded = decodeRallarCrdtUpdateEnvelope(updateEnvelope, '$', { maxPayloadBytes: 1000 });

        expect(decoded.left).toBeUndefined();
        expect(decoded.right).toBe(updateEnvelope);
    });
});
