import { Temporal } from '@js-temporal/polyfill';

import type { ALAdmissionBackendEntry } from '@shared/alm/al-admission-backend.ts';
import type { ALAdmissionDecoder } from '@shared/alm/al-admission-decoder.ts';
import type {
    ALAdmissionReadSession,
    ALAdmissionWorkBackend,
    ALAdmissionWorkWriteContext
} from '@shared/alm/al-admission-work-backend.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import { requireLivePersistenceWrite } from '@shared/persistence/persistence-write-deadline.ts';
import { toResourceEntrySnapshot } from '@shared/queuebox/resource-entry-observations.ts';
import {
    toKeyAsString,
    type Key,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';
import { TurnBatchedReads } from '@shared/resilience/turn-batched-reads.ts';

import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import { createPSqlResourceInboxRepository } from '../../queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '../../queuebox/postgres/p-sql-queue-box.ts';
import type { PSqlQueueReleaseTiming } from '../../queuebox/postgres/p-sql-queue-release-timing.ts';
import {
    computeResourceInboxObservation,
    computeResourceInboxObservedReplacement,
    PSqlResourceInboxEntryRepository
} from '../../queuebox/postgres/p-sql-resource-inbox-entry-repository.ts';
import type {
    ResourceInboxObservation,
    ResourceInboxObservedReplacement
} from '../../queuebox/postgres/replace-observed-resource-inbox-entry.ts';
import {
    computeResourceInboxEntryInsertValues,
    type ResourceInboxEntryInsertValues
} from '../../queuebox/postgres/resource-inbox-entry-insert-values.ts';
import { RuntimeStateWriteConflictError } from '../../runtime-state/optimistic-runtime-state-write.ts';
import {
    createTransactionBoundPSqlRuntimeStateRepository,
    PSqlRuntimeStateRepository
} from '../../runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { readRuntimeStateKeyEntries } from '../../runtime-state/read-batch/read-runtime-state-key-entries.ts';
import type { RuntimeStateEntry } from '../../runtime-state/runtime-state-repository.ts';
import {
    PSqlAdmissionMutationCollector,
    writePSqlAdmissionState,
    type PSqlAdmissionStateWrite
} from './p-sql-admission-mutation-collector.ts';

export namespace PSqlAdmissionWorkBackend {
    export interface Input {
        readonly sql: PSqlSql;
        readonly namespace: string;
        readonly nowMs: () => number;
        readonly releaseTiming?: PSqlQueueReleaseTiming.Port;
    }

    /** VARIANT ONLY (`claude/alm-receipt-end-variant`): a write's result and the commit it computed, not begun. */
    export interface ComputedWrite<T> {
        readonly result: T;
        readonly commit: PSqlAdmissionCommit;
    }
}

export class PSqlAdmissionWorkBackend implements ALAdmissionWorkBackend {
    readonly workQueue: PSqlQueueBox;
    private readonly sql: PSqlSql;
    private readonly repository: PSqlRuntimeStateRepository;
    private readonly namespace: string;
    private readonly nowMs: () => number;
    private readonly stateReads: TurnBatchedReads<string, RuntimeStateEntry | undefined>;
    private readonly workReads: TurnBatchedReads<Key, ResourceEntry | undefined>;

    constructor(input: PSqlAdmissionWorkBackend.Input) {
        const { sql, namespace, nowMs, releaseTiming } = input;
        this.sql = sql;
        this.nowMs = nowMs;
        this.repository = new PSqlRuntimeStateRepository(sql);
        this.workQueue = new PSqlQueueBox(
            createPSqlResourceInboxRepository(sql, () => new Date(this.nowMs())),
            () => Temporal.Instant.fromEpochMilliseconds(this.nowMs()),
            releaseTiming === undefined ? undefined : { namespace, port: releaseTiming }
        );
        this.namespace = namespace;
        this.stateReads = new TurnBatchedReads({
            toKeyId: (key) => key,
            readBatch: (keys) => readRuntimeStateKeyEntries(this.repository, namespace, keys)
        });
        const workEntries = new PSqlResourceInboxEntryRepository(sql, () => new Date(this.nowMs()));
        this.workReads = new TurnBatchedReads({
            toKeyId: toKeyAsString,
            readBatch: (keys) => readPSqlAdmissionWorkEntries(workEntries, keys)
        });
    }

    async ready(): Promise<void> {}

    /**
     * Autocommit gives each statement its own snapshot, never one across the chain, so the backend
     * is its own read session and every read is a fresh query. A chain that deliberately re-reads a
     * row -- the repair read, after it has captured the sender version that fences it -- must see
     * the row as it is now, not as some earlier statement found it. Reads issued in one turn share
     * one statement, which answers each of them no earlier than it asked. It returns the chain's own
     * promise rather than awaiting it: a session must not cost a caller an extra turn.
     */
    readWithin<T>(read: (session: ALAdmissionReadSession) => Promise<T>): Promise<T> {
        return read(this);
    }

    async readWork(key: Key): Promise<ResourceEntry | undefined> {
        return await this.workReads.read(key);
    }

    async read<V>(key: string, decode: ALAdmissionDecoder<V>): Promise<V | undefined> {
        return await new PSqlAdmissionMutationCollector(this.toCollectorDependencies()).read(key, decode);
    }

    async list<V>(prefix: string, decode: ALAdmissionDecoder<V>): Promise<readonly ALAdmissionBackendEntry<V>[]> {
        return await new PSqlAdmissionMutationCollector(this.toCollectorDependencies()).list(prefix, decode);
    }

    async write<T>(
        fn: (tx: ALAdmissionWorkWriteContext) => Promise<T>,
        executionExpiresAtMs: number | null = null
    ): Promise<T> {
        const { result, commit: computed } = await this.computeWrite(fn);
        requireLivePersistenceWrite(executionExpiresAtMs, this.nowMs());
        if (!hasPSqlAdmissionWrites(computed)) {
            return result;
        }
        try {
            await this.sql.begin(async (sql) => {
                requireLivePersistenceWrite(executionExpiresAtMs, this.nowMs());
                await writePSqlAdmissionCommit(sql, computed, () => new Date(this.nowMs()));
                requireLivePersistenceWrite(executionExpiresAtMs, this.nowMs());
            });
        }
        catch (error) {
            if (error instanceof RuntimeStateWriteConflictError) {
                throw new ALAdmissionBackendConflictError(
                    'AL admission apply conflict',
                    { cause: error }
                );
            }
            throw error;
        }
        return result;
    }

    /**
     * VARIANT ONLY (`claude/alm-receipt-end-variant`): the first half of `write`, which runs the callback over the
     * write buffer and computes the commit, and begins nothing.
     */
    async computeWrite<T>(
        fn: (tx: ALAdmissionWorkWriteContext) => Promise<T>
    ): Promise<PSqlAdmissionWorkBackend.ComputedWrite<T>> {
        const collector = new PSqlAdmissionWorkWriteBuffer({
            collector: this.toCollectorDependencies(),
            readWork: (key) => this.workReads.read(key)
        });
        const result = await fn(collector);
        return { result, commit: collector.computeCommit() };
    }

    private toCollectorDependencies(): PSqlAdmissionMutationCollector.Dependencies {
        return {
            repository: this.repository,
            readEntry: (key) => this.stateReads.read(key),
            namespace: this.namespace,
            nowEpochMs: this.nowMs
        };
    }
}

/** A commit's state statements and the work rows it holds, inserts and replaces, all computed before it begins. */
export interface PSqlAdmissionCommit {
    readonly state: readonly PSqlAdmissionStateWrite[];
    readonly holds: readonly ResourceInboxObservation[];
    readonly inserts: readonly ResourceInboxEntryInsertValues[];
    readonly replacements: readonly ResourceInboxObservedReplacement[];
}

namespace PSqlAdmissionWorkWriteBuffer {
    export interface Input {
        readonly collector: PSqlAdmissionMutationCollector.Dependencies;
        readonly readWork: (key: Key) => Promise<ResourceEntry | undefined>;
    }
}

class PSqlAdmissionWorkWriteBuffer extends PSqlAdmissionMutationCollector implements ALAdmissionWorkWriteContext {
    private readonly readStoredWork: (key: Key) => Promise<ResourceEntry | undefined>;
    private readonly workObservations = new Map<string, ResourceEntry | undefined>();
    private readonly claimedSlots = new Map<string, ResourceEntry>();
    private readonly pendingWork = new Map<string, ResourceEntry>();
    private readonly fenceKeys = new Set<string>();

    constructor(input: PSqlAdmissionWorkWriteBuffer.Input) {
        super(input.collector);
        this.readStoredWork = input.readWork;
    }

    async readWork(key: Key): Promise<ResourceEntry | undefined> {
        const keyString = toKeyAsString(key);
        const pending = this.pendingWork.get(keyString);
        if (pending !== undefined) {
            return toResourceEntrySnapshot(pending);
        }
        if (!this.workObservations.has(keyString)) {
            this.workObservations.set(keyString, await this.readStoredWork(key));
        }
        const observed = this.workObservations.get(keyString);
        return observed === undefined ? undefined : toResourceEntrySnapshot(observed);
    }

    /** Autocommit holds no snapshot to compare a re-read with, so the claim is the observation the commit fences. */
    async readClaimedWork(claimed: ResourceEntry): Promise<ResourceEntry | undefined> {
        const keyString = toKeyAsString(claimed.key);
        if (!this.workObservations.has(keyString)) {
            const snapshot = toResourceEntrySnapshot(claimed);
            this.workObservations.set(keyString, snapshot);
            this.claimedSlots.set(keyString, snapshot);
        }
        return await this.readWork(claimed.key);
    }

    writeWork(entry: ResourceEntry): void {
        const key = toKeyAsString(entry.key);
        if (!this.workObservations.has(key) || this.pendingWork.has(key)) {
            throw new TypeError('Admission work requires one write after its slot has been read');
        }
        this.pendingWork.set(key, toResourceEntrySnapshot(entry));
    }

    async setFence<V>(key: string, value: V, expireAtTimestamp?: number): Promise<void> {
        this.fenceKeys.add(key);
        await this.set(key, value, expireAtTimestamp);
    }

    /** A hold on each claimed row the commit does not rewrite, then every pending write against its observed slot. */
    computeCommit(): PSqlAdmissionCommit {
        const pending = [...this.pendingWork].map(([key, entry]) => ({
            entry,
            expected: this.workObservations.get(key)
        }));
        return {
            state: this.computeStateWrites(this.fenceKeys),
            holds: [...this.claimedSlots]
                .filter(([key]) => !this.pendingWork.has(key))
                .map(([, claimed]) => computeResourceInboxObservation(claimed)),
            inserts: pending.flatMap(({ entry, expected }) =>
                expected === undefined ? [computeResourceInboxEntryInsertValues(entry)] : []
            ),
            replacements: pending.flatMap(({ entry, expected }) =>
                expected === undefined ? [] : [computeResourceInboxObservedReplacement(expected, entry)]
            )
        };
    }
}

export function hasPSqlAdmissionWrites(computed: PSqlAdmissionCommit): boolean {
    return computed.state.length > 0 || computed.inserts.length > 0 || computed.replacements.length > 0;
}

/**
 * The state statements first, each fence a conditional write in key order before every other row, then one statement
 * holding every claimed row the commit does not rewrite, one inserting every new work row and one replacing each
 * rewritten row; a row that moved since its observation rolls the commit back as a conflict. A held row stays locked
 * until COMMIT, so timed-out reservation recovery, which skips locked rows, cannot take that claim between its check
 * and COMMIT ("Row locks" in `packages/shared-server/docs/persistence-and-replay.md`). Exported, and so bound to any
 * caller's transaction, on the variant branch alone (`claude/alm-receipt-end-variant`).
 */
export async function writePSqlAdmissionCommit(
    sql: PSqlSql,
    computed: PSqlAdmissionCommit,
    now: () => Date
): Promise<void> {
    const repository = createTransactionBoundPSqlRuntimeStateRepository(sql);
    for (const state of computed.state) {
        await writePSqlAdmissionState(repository, state);
    }
    const work = new PSqlResourceInboxEntryRepository(sql, now);
    if (
        !await work.lockAllObserved(computed.holds) ||
        !await work.tryWriteAllComputedIfAbsentOrReplaceExpired(computed.inserts)
    ) {
        throw new ALAdmissionBackendConflictError('AL admission work write conflicted');
    }
    for (const replacement of computed.replacements) {
        if (await work.writeObservedReplacement(replacement) === null) {
            throw new ALAdmissionBackendConflictError('AL admission work write conflicted');
        }
    }
}

async function readPSqlAdmissionWorkEntries(
    entries: PSqlResourceInboxEntryRepository,
    keys: readonly Key[]
): Promise<readonly (ResourceEntry | undefined)[]> {
    if (keys.length === 1) {
        return [await entries.findByKey(keys[0]!) ?? undefined];
    }
    return await entries.findByKeys(keys);
}
