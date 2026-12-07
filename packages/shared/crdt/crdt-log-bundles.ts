import { canonicalRallarCrdtDocumentRef, toRallarCrdtDocumentKey } from './crdt-document-key.ts';
import type { RallarCrdtDocumentMetadata, RallarCrdtDurableUpdateRecord } from './crdt-durable-log.ts';
import { hashRallarCrdtJson, hashRallarCrdtUpdateEnvelope } from './crdt-hash.ts';
import type {
    RallarCrdtDocumentHealth,
    RallarCrdtJsonPrimitive,
    RallarCrdtJsonValue,
    RallarCrdtDocumentRef,
    RallarCrdtOperationBatch,
    RallarCrdtSnapshotEnvelope,
    RallarCrdtUpdateEnvelope,
    RallarCrdtValidationIssue,
    RallarCrdtValidationResult
} from './crdt-types.ts';
import { findAppendSequenceGaps } from './find-append-sequence-gaps.ts';

export interface RallarCrdtDebugBundleRedaction {
    readonly payloadsRedacted: boolean;
    readonly sensitiveFields?: readonly string[];
    readonly reason?: string;
}

export interface RallarCrdtDebugBundle<TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch> {
    readonly format: 'rallar.crdt.debug-bundle.v1';
    readonly exportedAtEpochMs: number;
    readonly reason: string;
    readonly document: RallarCrdtDocumentRef;
    readonly documentKey: string;
    readonly metadata?: RallarCrdtDocumentMetadata;
    readonly snapshot?: RallarCrdtSnapshotEnvelope;
    readonly records: readonly RallarCrdtDurableUpdateRecord<TPayload>[];
    readonly health?: RallarCrdtDocumentHealth;
    readonly redaction: RallarCrdtDebugBundleRedaction;
    readonly integrity: RallarCrdtBundleIntegrity;
}

export interface RallarCrdtBundleIntegrity {
    readonly bundleHash: string;
    readonly documentRefHash: string;
    readonly snapshotHash?: string;
    readonly updateHashes: Readonly<Record<string, string>>;
    readonly firstAppendSequence?: number;
    readonly lastAppendSequence?: number;
    readonly updateCount: number;
    readonly sequenceGaps: readonly number[];
}

export interface RallarCrdtIntegrityReport extends RallarCrdtValidationResult {
    readonly documentKey: string;
    readonly checkedUpdateCount: number;
    readonly sequenceGaps: readonly number[];
    readonly bundleHash?: string;
}

export interface RallarCrdtBackupBundle<TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch> {
    readonly format: 'rallar.crdt.backup-bundle.v1';
    readonly exportedAtEpochMs: number;
    readonly document: RallarCrdtDocumentRef;
    readonly documentKey: string;
    readonly metadata: RallarCrdtDocumentMetadata;
    readonly snapshot?: RallarCrdtSnapshotEnvelope;
    readonly records: readonly RallarCrdtDurableUpdateRecord<TPayload>[];
    readonly integrity: RallarCrdtBundleIntegrity;
}

export interface RallarCrdtRestoreResult {
    readonly document: RallarCrdtDocumentRef;
    readonly documentKey: string;
    readonly restoredUpdateCount: number;
    readonly restoredSnapshot: boolean;
    readonly firstAppendSequence?: number;
    readonly lastAppendSequence?: number;
}

export interface RallarCrdtDebugBundleExportOptions {
    readonly reason?: string;
    readonly exportedAtEpochMs?: number;
    readonly redaction?: RallarCrdtDebugBundleRedaction;
}

export interface RallarCrdtBackupBundleExportOptions {
    readonly exportedAtEpochMs?: number;
}

export interface RallarCrdtRestoreBackupBundleOptions {
    readonly overwrite?: boolean;
}

export interface CreateRallarCrdtDebugBundleInput<
    TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch,
> {
    readonly exportedAtEpochMs: number;
    readonly reason: string;
    readonly document: RallarCrdtDocumentRef;
    readonly metadata?: RallarCrdtDocumentMetadata;
    readonly snapshot?: RallarCrdtSnapshotEnvelope;
    readonly records: readonly RallarCrdtDurableUpdateRecord<TPayload>[];
    readonly health?: RallarCrdtDocumentHealth;
    readonly redaction?: RallarCrdtDebugBundleRedaction;
}

export function createRallarCrdtDebugBundle<TPayload extends RallarCrdtOperationBatch>(
    input: CreateRallarCrdtDebugBundleInput<TPayload>
): RallarCrdtDebugBundle<TPayload> {
    const documentKey = toRallarCrdtDocumentKey(input.document);
    const redaction = input.redaction ?? {
        payloadsRedacted: false
    };
    const records = redaction.payloadsRedacted ? input.records.map(redactDebugRecord) : input.records;
    const withoutIntegrity = {
        format: 'rallar.crdt.debug-bundle.v1' as const,
        exportedAtEpochMs: input.exportedAtEpochMs,
        reason: input.reason,
        document: input.document,
        documentKey,
        metadata: input.metadata,
        snapshot: input.snapshot,
        records,
        health: input.health,
        redaction
    };
    return {
        ...withoutIntegrity,
        integrity: createBundleIntegrity(withoutIntegrity)
    };
}

export interface CreateRallarCrdtBackupBundleInput<
    TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch,
> {
    readonly exportedAtEpochMs: number;
    readonly document: RallarCrdtDocumentRef;
    readonly metadata: RallarCrdtDocumentMetadata;
    readonly snapshot?: RallarCrdtSnapshotEnvelope;
    readonly records: readonly RallarCrdtDurableUpdateRecord<TPayload>[];
}

export function createRallarCrdtBackupBundle<TPayload extends RallarCrdtOperationBatch>(
    input: CreateRallarCrdtBackupBundleInput<TPayload>
): RallarCrdtBackupBundle<TPayload> {
    const documentKey = toRallarCrdtDocumentKey(input.document);
    const withoutIntegrity = {
        format: 'rallar.crdt.backup-bundle.v1' as const,
        exportedAtEpochMs: input.exportedAtEpochMs,
        document: input.document,
        documentKey,
        metadata: input.metadata,
        snapshot: input.snapshot,
        records: input.records
    };
    return {
        ...withoutIntegrity,
        integrity: createBundleIntegrity(withoutIntegrity)
    };
}

export function verifyRallarCrdtDebugBundle(
    bundle: RallarCrdtDebugBundle | RallarCrdtBackupBundle
): RallarCrdtIntegrityReport {
    const issues: RallarCrdtValidationIssue[] = [];
    const expectedDocumentKey = toRallarCrdtDocumentKey(bundle.document);

    if (bundle.documentKey !== expectedDocumentKey) {
        issues.push({
            path: '$.documentKey',
            code: 'document-key-mismatch',
            message: 'CRDT bundle documentKey does not match the document ref.'
        });
    }

    if (bundle.integrity.documentRefHash !== hashDocumentRef(bundle.document)) {
        issues.push({
            path: '$.integrity.documentRefHash',
            code: 'document-ref-hash-mismatch',
            message: 'CRDT bundle document ref hash does not match.'
        });
    }

    for (const record of bundle.records) {
        if (toRallarCrdtDocumentKey(record.update.document) !== expectedDocumentKey) {
            issues.push({
                path: `$.records.${record.update.updateId}.document`,
                code: 'record-document-mismatch',
                message: 'CRDT bundle record belongs to another document.'
            });
        }

        const actualHash = hashRallarCrdtUpdateEnvelope(record.update);
        const expectedHash = bundle.integrity.updateHashes[record.update.updateId];
        if (expectedHash !== actualHash) {
            issues.push({
                path: `$.integrity.updateHashes.${record.update.updateId}`,
                code: 'update-hash-mismatch',
                message: 'CRDT bundle update hash does not match the update envelope.'
            });
        }
        if (record.append.acceptedUpdateHash !== actualHash) {
            issues.push({
                path: `$.records.${record.update.updateId}.append.acceptedUpdateHash`,
                code: 'accepted-update-hash-mismatch',
                message: 'CRDT append metadata hash does not match the update envelope.'
            });
        }
    }

    const sequenceGaps = findAppendSequenceGaps(bundle.records);
    if (sequenceGaps.length > 0) {
        issues.push({
            path: '$.records',
            code: 'append-sequence-gap',
            message: 'CRDT bundle append sequences are not contiguous.'
        });
    }

    const expectedBundleHash = hashBundleWithoutHash(bundle);
    if (bundle.integrity.bundleHash !== expectedBundleHash) {
        issues.push({
            path: '$.integrity.bundleHash',
            code: 'bundle-hash-mismatch',
            message: 'CRDT bundle hash does not match bundle contents.'
        });
    }

    return {
        valid: issues.length === 0,
        issues,
        documentKey: expectedDocumentKey,
        checkedUpdateCount: bundle.records.length,
        sequenceGaps,
        bundleHash: expectedBundleHash
    };
}

function createBundleIntegrity<TPayload extends RallarCrdtOperationBatch>(
    bundle:
        | Omit<RallarCrdtDebugBundle<TPayload>, 'integrity'>
        | Omit<RallarCrdtBackupBundle<TPayload>, 'integrity'>
): RallarCrdtBundleIntegrity {
    const sequences = bundle.records.map((record) => record.append.appendSequence);
    const integrityWithoutHash = {
        documentRefHash: hashDocumentRef(bundle.document),
        snapshotHash: bundle.snapshot ? hashJsonSerializable(bundle.snapshot) : undefined,
        updateHashes: Object.fromEntries(
            bundle.records.map((record) => [
                record.update.updateId,
                hashRallarCrdtUpdateEnvelope(record.update)
            ])
        ),
        firstAppendSequence: sequences[0],
        lastAppendSequence: sequences.at(-1),
        updateCount: bundle.records.length,
        sequenceGaps: findAppendSequenceGaps(bundle.records)
    };

    return {
        bundleHash: hashBundleWithIntegrity(bundle, integrityWithoutHash),
        ...integrityWithoutHash
    };
}

function redactDebugRecord<TPayload extends RallarCrdtOperationBatch>(
    record: RallarCrdtDurableUpdateRecord<TPayload>
): RallarCrdtDurableUpdateRecord<TPayload> {
    const redactedPayload: TPayload = {
        ...record.update.payload,
        operations: []
    };
    Reflect.deleteProperty(redactedPayload, 'encryption');
    const { hash: _discardedHash, ...originalUpdateWithoutHash } = record.update;
    const updateWithoutHash = {
        ...originalUpdateWithoutHash,
        payload: redactedPayload
    };
    const redactedHash = hashRallarCrdtUpdateEnvelope(
        updateWithoutHash as RallarCrdtUpdateEnvelope<TPayload>
    );
    const redactedUpdate = {
        ...updateWithoutHash,
        hash: redactedHash
    } as RallarCrdtUpdateEnvelope<TPayload>;

    return {
        ...record,
        update: redactedUpdate,
        append: {
            ...record.append,
            acceptedUpdateHash: redactedHash
        }
    };
}

function hashBundleWithoutHash(
    bundle:
        | RallarCrdtDebugBundle
        | RallarCrdtBackupBundle
        | Omit<RallarCrdtDebugBundle, 'integrity'>
        | Omit<RallarCrdtBackupBundle, 'integrity'>
): string {
    if ('integrity' in bundle) {
        const { bundleHash: _bundleHash, ...integrityWithoutHash } = bundle.integrity;
        return hashBundleWithIntegrity(bundle, integrityWithoutHash);
    }

    return hashJsonSerializable(bundle);
}

function hashBundleWithIntegrity(
    bundle:
        | RallarCrdtDebugBundle
        | RallarCrdtBackupBundle
        | Omit<RallarCrdtDebugBundle, 'integrity'>
        | Omit<RallarCrdtBackupBundle, 'integrity'>,
    integrityWithoutHash: Omit<RallarCrdtBundleIntegrity, 'bundleHash'>
): string {
    return hashJsonSerializable({
        ...bundle,
        integrity: integrityWithoutHash
    });
}

function hashDocumentRef(document: RallarCrdtDocumentRef): string {
    return hashRallarCrdtJson(canonicalRallarCrdtDocumentRef(document));
}

function hashJsonSerializable(value: object): string {
    return hashRallarCrdtJson(stripUndefined(value));
}

function stripUndefined(value: object | RallarCrdtJsonPrimitive): RallarCrdtJsonValue {
    if (Array.isArray(value)) return value.map(stripUndefined);
    if (value === null || typeof value !== 'object') return value;
    const entries: [string, object | RallarCrdtJsonPrimitive | undefined][] = Object.entries(value);
    const fields: [string, RallarCrdtJsonValue][] = [];
    for (const [key, field] of entries) {
        if (field !== undefined) fields.push([key, stripUndefined(field)]);
    }
    return Object.fromEntries(fields);
}
