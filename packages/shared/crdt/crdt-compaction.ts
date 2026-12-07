import type { RallarCrdtDurableUpdateRecord } from './crdt-durable-log.ts';
import { isRallarCrdtEncryptedOperationBatch } from './crdt-encryption.ts';
import { createRallarCrdtDocument } from './crdt-operations.ts';
import type { RallarCrdtDocumentRef, RallarCrdtOperationBatch, RallarCrdtSnapshotEnvelope } from './crdt-types.ts';
import { findAppendSequenceGaps } from './crdt-append-sequence-gaps.ts';

export type RallarCrdtDestructiveCompactionSafetyCode =
    | 'safe'
    | 'no-snapshot'
    | 'missing-crdt-state'
    | 'append-sequence-gap'
    | 'snapshot-includes-unknown-update'
    | 'no-compactable-updates'
    | 'encrypted-log-requires-key-authorized-snapshot';

export interface RallarCrdtDestructiveCompactionSafety {
    readonly safe: boolean;
    readonly code: RallarCrdtDestructiveCompactionSafetyCode;
    readonly reason: string;
    readonly compactableUpdateIds: readonly string[];
}

export interface CreateRallarCrdtCompactedSnapshotInput<
    TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch,
> {
    readonly document: RallarCrdtDocumentRef;
    readonly records: readonly RallarCrdtDurableUpdateRecord<TPayload>[];
    readonly replicaId?: string;
    readonly reason?: string;
    readonly now?: () => number;
    readonly createSnapshotId?: () => string;
}

export interface EvaluateRallarCrdtDestructiveCompactionSafetyInput<
    TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch,
> {
    readonly snapshot?: RallarCrdtSnapshotEnvelope;
    readonly records: readonly RallarCrdtDurableUpdateRecord<TPayload>[];
    readonly allowEncryptedWithSuppliedState?: boolean;
}

export function createRallarCrdtCompactedSnapshot<
    TValue = RallarCrdtSnapshotEnvelope['value'],
    TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch,
>(input: CreateRallarCrdtCompactedSnapshotInput<TPayload>): RallarCrdtSnapshotEnvelope<TValue> {
    if (input.records.some((record) => isRallarCrdtEncryptedOperationBatch(record.update.payload))) {
        throw new Error(
            'Cannot server-compact encrypted CRDT logs without a supplied compact snapshot.'
        );
    }

    const document = createRallarCrdtDocument<TValue, TPayload>({
        ref: input.document,
        replicaId: input.replicaId ?? 'rallar-crdt-compactor',
        now: input.now,
        createSnapshotId: input.createSnapshotId
    });

    for (
        const record of [...input.records].sort(
            (left, right) => left.append.appendSequence - right.append.appendSequence
        )
    ) {
        document.apply(record.update);
    }

    return document.snapshot(input.reason ?? 'non-destructive-compaction');
}

export function evaluateRallarCrdtDestructiveCompactionSafety<
    TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch,
>(
    input: EvaluateRallarCrdtDestructiveCompactionSafetyInput<TPayload>
): RallarCrdtDestructiveCompactionSafety {
    const snapshot = input.snapshot;
    if (!snapshot) {
        return destructiveCompactionBlocked(
            'no-snapshot',
            'Destructive CRDT compaction requires a compact snapshot boundary.'
        );
    }
    if (!snapshot.metadata.crdtState) {
        return destructiveCompactionBlocked(
            'missing-crdt-state',
            'Destructive CRDT compaction requires a snapshot CRDT-state sidecar.'
        );
    }

    const sequenceGaps = findAppendSequenceGaps(input.records);
    if (sequenceGaps.length > 0) {
        return destructiveCompactionBlocked(
            'append-sequence-gap',
            'Destructive CRDT compaction requires contiguous append records.'
        );
    }

    const recordIds = new Set(input.records.map((record) => record.update.updateId));
    const unknownIncluded = snapshot.includedUpdateIds.find((updateId) => !recordIds.has(updateId));
    if (unknownIncluded) {
        return destructiveCompactionBlocked(
            'snapshot-includes-unknown-update',
            `Snapshot includes update ${unknownIncluded}, which is not present in the candidate records.`
        );
    }

    const compactableUpdateIds = input.records
        .filter((record) => snapshot.includedUpdateIds.includes(record.update.updateId))
        .map((record) => record.update.updateId)
        .sort();
    if (compactableUpdateIds.length === 0) {
        return destructiveCompactionBlocked(
            'no-compactable-updates',
            'Snapshot does not include any candidate records to compact.'
        );
    }

    const hasEncryptedRecords = input.records.some((record) =>
        isRallarCrdtEncryptedOperationBatch(record.update.payload)
    );
    if (hasEncryptedRecords && !input.allowEncryptedWithSuppliedState) {
        const reason = 'Encrypted CRDT logs require an explicit client/key-authorized compact snapshot ' +
            'before destructive compaction.';
        return destructiveCompactionBlocked('encrypted-log-requires-key-authorized-snapshot', reason);
    }

    return {
        safe: true,
        code: 'safe',
        reason: 'CRDT snapshot is a safe destructive compaction boundary for the included records.',
        compactableUpdateIds
    };
}

function destructiveCompactionBlocked(
    code: Exclude<RallarCrdtDestructiveCompactionSafetyCode, 'safe'>,
    reason: string
): RallarCrdtDestructiveCompactionSafety {
    return {
        safe: false,
        code,
        reason,
        compactableUpdateIds: []
    };
}
