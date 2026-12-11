import { describe, expect, it } from 'vitest';

import {
    decodeRallarCrdtCatchUpRequestEnvelope,
    decodeRallarCrdtCatchUpResponseEnvelope
} from '@shared-server/rallar-system/crdt/realtime/decode-rallar-crdt-catch-up-envelope.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type {
    RallarCrdtCatchUpRequestEnvelope,
    RallarCrdtCatchUpResponseEnvelope,
    RallarCrdtDocumentRef,
    RallarCrdtValidationIssue,
    RallarCrdtValidationOptions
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

const catchUpRequest: RallarCrdtCatchUpRequestEnvelope = {
    protocolVersion: 1,
    requestId: 'catch-up-1',
    replicaId: 'replica-a',
    createdAtEpochMs: 1000,
    afterSequence: 3,
    afterCursor: 'cursor-1',
    maxUpdateCount: 10,
    includeSnapshot: true,
    document: documentRef
};

const catchUpResponse: RallarCrdtCatchUpResponseEnvelope = {
    protocolVersion: 1,
    requestId: 'catch-up-1',
    createdAtEpochMs: 2000,
    document: documentRef,
    page: { document: documentRef, records: [], hasMore: false }
};

interface FieldRefusal {
    readonly field: string;
    readonly value: ApiJsonValue;
    readonly issue: RallarCrdtValidationIssue;
}

interface CatchUpDecoderCase {
    readonly name: string;
    readonly decode: (
        value: DecoderInput,
        path: string,
        options: RallarCrdtValidationOptions
    ) => Either<readonly RallarCrdtValidationIssue[], object>;
    readonly valid: object;
    readonly notAnObject: Readonly<{ code: string; message: string; }>;
    readonly fieldRefusals: readonly FieldRefusal[];
}

const sharedFieldRefusals: readonly FieldRefusal[] = [
    {
        field: 'protocolVersion',
        value: 2,
        issue: { path: '$.protocolVersion', code: 'unknown-protocol-version', message: 'Expected 1.' }
    },
    {
        field: 'requestId',
        value: ' ',
        issue: { path: '$.requestId', code: 'invalid-non-empty-string', message: 'Expected a non-empty string.' }
    },
    {
        field: 'createdAtEpochMs',
        value: -1,
        issue: { path: '$.createdAtEpochMs', code: 'invalid-non-negative-integer', message: 'Expected a non-negative integer.' }
    },
    {
        field: 'document',
        value: 'document-1',
        issue: { path: '$.document', code: 'invalid-document-ref', message: 'CRDT document ref must be an object.' }
    }
];

const catchUpDecoderCases: readonly CatchUpDecoderCase[] = [
    {
        name: 'decodeRallarCrdtCatchUpRequestEnvelope',
        decode: decodeRallarCrdtCatchUpRequestEnvelope,
        valid: catchUpRequest,
        notAnObject: { code: 'invalid-catch-up-request', message: 'CRDT catch-up request must be an object.' },
        fieldRefusals: [
            ...sharedFieldRefusals,
            {
                field: 'replicaId',
                value: '',
                issue: { path: '$.replicaId', code: 'invalid-non-empty-string', message: 'Expected a non-empty string.' }
            },
            {
                field: 'afterSequence',
                value: 1.5,
                issue: { path: '$.afterSequence', code: 'invalid-non-negative-integer', message: 'Expected a non-negative integer.' }
            },
            {
                field: 'afterCursor',
                value: '',
                issue: { path: '$.afterCursor', code: 'invalid-non-empty-string', message: 'Expected a non-empty string.' }
            },
            {
                field: 'maxUpdateCount',
                value: -1,
                issue: { path: '$.maxUpdateCount', code: 'invalid-non-negative-integer', message: 'Expected a non-negative integer.' }
            },
            {
                field: 'includeSnapshot',
                value: 'yes',
                issue: { path: '$.includeSnapshot', code: 'invalid-include-snapshot', message: 'CRDT catch-up includeSnapshot must be boolean.' }
            }
        ]
    },
    {
        name: 'decodeRallarCrdtCatchUpResponseEnvelope',
        decode: decodeRallarCrdtCatchUpResponseEnvelope,
        valid: catchUpResponse,
        notAnObject: { code: 'invalid-catch-up-response', message: 'CRDT catch-up response must be an object.' },
        fieldRefusals: [
            ...sharedFieldRefusals,
            {
                field: 'page',
                value: [],
                issue: { path: '$.page', code: 'invalid-catch-up-page', message: 'CRDT catch-up response page must be an object.' }
            }
        ]
    }
];

const notObjects: readonly DecoderInput[] = [undefined, null, 'text', 7, true, []];

describe.each(catchUpDecoderCases)('$name', ({ decode, valid, notAnObject, fieldRefusals }) => {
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

    it.each(fieldRefusals)('refuses an invalid $field with $issue.code', ({ field, value, issue }) => {
        const decoded = decode({ ...valid, [field]: value }, '$', {});

        expect(decoded.right).toBeUndefined();
        expect(decoded.left).toEqual([issue]);
    });
});
