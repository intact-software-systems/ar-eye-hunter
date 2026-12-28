import { lstat, readFile } from 'node:fs/promises';

import { recordRallarTiming, type RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import type {
    ControlRunSnapshot,
    ControlRunSnapshotBounds,
    ControlServerSnapshot
} from '@shared-test/rallar-bb-test/control-snapshots.ts';
import { decodeControlRunCompletion } from '@shared-test/rallar-bb-test/control/control-run-completion.ts';
import { decodeArrayItems } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/artifact-json-value-guards.ts';
import { decodeControlDistributedRunSnapshot } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/decode-control-distributed-run-snapshot.ts';
import { decodeControlRunSnapshot } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/decode-control-run-snapshot.ts';
import {
    decodeControlFleetRunReportCollection,
    type ControlFleetRunReportCollectionRefusal
} from '@shared-test/rallar-bb-test/fleet-report-validation.ts';
import { isJsonRecordValue } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { ThrottledFlush } from '@shared/resilience/timing/throttled-flush.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { ControlSnapshotRevision } from './control-service-snapshots.ts';
import type { RallarBlackBoxControlService } from './control-service.ts';
import {
    toJsonPieces,
    writeSlicedJsonFile,
    type SlicedJsonFileWrite
} from './run-completion/control-sliced-json-file.ts';

export interface ControlSnapshotPersistenceInput {
    readonly storageDir: string | undefined;
    readonly retentionMaxRuns: number;
    readonly snapshotBounds: ControlRunSnapshotBounds;
    /** The least time between two snapshot writes; a distributed-run lifecycle change writes at once. */
    readonly flushIntervalMs: number;
    readonly controlService: Pick<
        RallarBlackBoxControlService,
        | 'applyCompletedRunRetention'
        | 'removeUnendedRuns'
        | 'restoreSnapshot'
        | 'snapshotForPersistence'
        | 'snapshotLifecycleRevision'
        | 'snapshotRevision'
    >;
    readonly deleteRuns: (runIds: readonly string[]) => void;
    readonly timers: Timers;
    /** Absent when flushes are not timed. */
    readonly timingSink: RallarTimingSink | undefined;
}

export type ControlSnapshotRestoreStatus = 'restored' | 'absent' | 'disabled';

/** The creation time tells a run from a later one of the same name. */
export type SavedControlRunIdentity = Pick<ControlRunSnapshot, 'createdAtEpochMs' | 'runId'>;

interface WriteControlSnapshotFileInput {
    readonly path: string;
    readonly tempPath: string;
    readonly savedAtEpochMs: number;
    readonly snapshot: ControlServerSnapshot;
}

const SNAPSHOT_FILE_SCHEMA_VERSION = 1;

/**
 * Writes the whole snapshot at most once per flush interval: at once when the interval has passed or the
 * distributed-run lifecycle moved since the last write, otherwise trailing the changes inside the interval. A deletion and the first run token of a run
 * are written before they are answered. It skips the serialization when the service revision has not
 * moved since the last write. One write is in flight at a time.
 */
export class ControlSnapshotPersistence {
    private readonly input: ControlSnapshotPersistenceInput;
    private readonly flush: ThrottledFlush;
    private sequence = 0;
    private flushedLifecycle: string | undefined;
    private written: ControlSnapshotRevision | undefined;
    private lastWriteSucceeded = false;
    /** The runs in the last snapshot that was written. */
    private writtenRuns: ReadonlySet<string> = new Set();

    constructor(input: ControlSnapshotPersistenceInput) {
        this.input = input;
        this.flush = new ThrottledFlush(
            { timers: input.timers, write: () => this.writeChangedSnapshot() },
            { minIntervalMs: input.flushIntervalMs, firstMarkDelayMs: 0 }
        );
    }

    async restore(): Promise<Either<Error, ControlSnapshotRestoreStatus>> {
        if (!this.input.storageDir) {
            return Either.ofRight('disabled');
        }
        const restored = await restoreSnapshotFile(toSnapshotPath(this.input.storageDir), this.input.controlService);
        restored.foldLeft((error) => console.warn(error.message));
        return restored;
    }

    persist(): void {
        applyAutomaticRetention(this.input);
        void this.markChange(this.input.controlService.snapshotLifecycleRevision() !== this.flushedLifecycle);
    }

    /** Writes at once. Whether the file now holds every change so far; a write that failed is logged. */
    async persistNow(): Promise<boolean> {
        applyAutomaticRetention(this.input);
        await this.markChange(true);
        return !this.input.storageDir || this.lastWriteSucceeded;
    }

    /** Removes the runs that never ended and fell silent, and writes at once; a server that keeps every run keeps them. */
    removeUnendedRuns(): void {
        if (this.input.retentionMaxRuns === 0) {
            return;
        }
        const deletedRunIds = this.input.controlService.removeUnendedRuns();
        if (deletedRunIds.length > 0) {
            this.input.deleteRuns(deletedRunIds);
            void this.markChange(true);
        }
    }

    /** Whether a restarted server would know this run, writing at once when no write has held it yet. */
    async saveRun(run: SavedControlRunIdentity): Promise<boolean> {
        if (!this.input.storageDir || this.writtenRuns.has(toWrittenRunKey(run))) {
            this.persist();
            return true;
        }
        await this.persistNow();
        return this.writtenRuns.has(toWrittenRunKey(run));
    }

    /** Writes an unsaved change at once; shutdown awaits it. */
    async stop(): Promise<void> {
        await this.flush.stop();
    }

    private async markChange(urgent: boolean): Promise<void> {
        if (!this.input.storageDir) {
            return;
        }
        const snapshotPath = toSnapshotPath(this.input.storageDir);
        await this.flush.mark(urgent).catch((error) =>
            console.warn(`Could not persist control snapshot to ${snapshotPath}: ${toError(error).message}`)
        );
    }

    private async writeChangedSnapshot(): Promise<void> {
        const { storageDir, controlService, snapshotBounds, timers } = this.input;
        const savedAtEpochMs = timers.nowMs();
        const revision = controlService.snapshotRevision();
        this.flushedLifecycle = revision.lifecycle;
        if (!storageDir || revision.content === this.written?.content) {
            this.lastWriteSucceeded = true;
            return;
        }
        this.lastWriteSucceeded = false;
        const snapshot = controlService.snapshotForPersistence(snapshotBounds);
        const write = await writeControlSnapshotFile({
            path: toSnapshotPath(storageDir),
            tempPath: `${toSnapshotPath(storageDir)}.tmp-${process.pid}-${savedAtEpochMs}-${this.sequence += 1}`,
            savedAtEpochMs,
            snapshot
        });
        recordSnapshotFlushTiming(this.input.timingSink, write);
        this.lastWriteSucceeded = write.written;
        if (write.written) {
            this.written = revision;
            this.writtenRuns = new Set(snapshot.runs.map(toWrittenRunKey));
        }
    }
}

function toWrittenRunKey({ runId, createdAtEpochMs }: SavedControlRunIdentity): string {
    return `${createdAtEpochMs}:${runId}`;
}

function applyAutomaticRetention(input: ControlSnapshotPersistenceInput): void {
    const deletedRunIds = input.controlService.applyCompletedRunRetention(input.retentionMaxRuns);
    if (deletedRunIds.length > 0) {
        input.deleteRuns(deletedRunIds);
    }
}

function toSnapshotPath(storageDir: string): string {
    return `${storageDir.replace(/\/+$/, '')}/control-snapshot.json`;
}

function isNotFound(error: unknown): boolean {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

function recordSnapshotFlushTiming(sink: RallarTimingSink | undefined, write: SlicedJsonFileWrite): void {
    recordRallarTiming({
        sink,
        event: {
            component: 'rallar-black-box-control',
            operation: 'snapshot.flush',
            details: {
                bytes: write.bytes,
                serializeMs: Math.round(write.serializeMs),
                writeMs: Math.round(write.writeMs)
            }
        },
        status: write.written ? 'ok' : 'error',
        durationMs: write.serializeMs + write.writeMs
    });
}

/** The file holds the sliced snapshot inside a small envelope; see `writeSlicedJsonFile` for the slicing. */
async function writeControlSnapshotFile(input: WriteControlSnapshotFileInput): Promise<SlicedJsonFileWrite> {
    const write = await writeSlicedJsonFile({
        path: input.path,
        tempPath: input.tempPath,
        pieces: toSnapshotFilePieces(input.snapshot, input.savedAtEpochMs)
    });
    if (write.failure !== undefined) {
        console.warn(`Could not persist control snapshot to ${input.path}: ${write.failure}`);
    }
    return write;
}

function* toSnapshotFilePieces(snapshot: ControlServerSnapshot, savedAtEpochMs: number): Generator<string> {
    yield `{"schemaVersion":${SNAPSHOT_FILE_SCHEMA_VERSION},"savedAtEpochMs":${savedAtEpochMs},"snapshot":`;
    yield* toJsonPieces(snapshot, 0);
    yield '}';
}

async function restoreSnapshotFile(
    path: string,
    controlService: ControlSnapshotPersistenceInput['controlService']
): Promise<Either<Error, ControlSnapshotRestoreStatus>> {
    try {
        await lstat(path);
    }
    catch (error) {
        if (isNotFound(error)) {
            return Either.ofRight('absent');
        }
        return Either.ofLeft(new Error(`Could not restore control snapshot from ${path}: ${toError(error).message}`));
    }
    try {
        return decodeSnapshotFile(JSON.parse(await readFile(path, 'utf8'))).fold(
            (issue) =>
                Either.ofLeft<Error, ControlSnapshotRestoreStatus>(
                    new Error(`Could not restore control snapshot from ${path}: ${issue}`)
                ),
            (snapshot) => {
                controlService.restoreSnapshot(snapshot);
                console.log(`Restored Rallar black-box control snapshot from ${path}`);
                return Either.ofRight<Error, ControlSnapshotRestoreStatus>('restored');
            }
        );
    }
    catch (error) {
        return Either.ofLeft(new Error(`Could not restore control snapshot from ${path}: ${toError(error).message}`));
    }
}

/** A snapshot written before one of its fields became required does not decode and is not loaded. */
function decodeSnapshotFile(value: unknown): Either<string, ControlServerSnapshot> {
    if (!isJsonRecordValue(value) || !isJsonRecordValue(value.snapshot)) {
        return Either.ofLeft('the file holds no control snapshot object');
    }
    const { runs, distributedRuns, fleetReports } = value.snapshot;
    if (!Array.isArray(fleetReports)) {
        return Either.ofLeft('fleetReports must be an array');
    }
    const fleet = decodeControlFleetRunReportCollection(fleetReports).mapLeft(toFleetReportsIssueText);
    const decodedDistributedRuns = decodeArrayItems(
        distributedRuns,
        'distributedRuns',
        (run, runPath) => decodeControlDistributedRunSnapshot(run).mapLeft((issue) => `${runPath}: ${issue}`)
    );
    const decodedRuns = decodeArrayItems(
        runs,
        'runs',
        (run, runPath) => decodePersistedControlRun(run).mapLeft((issue) => `${runPath}: ${issue}`)
    );
    return fleet.flatMap(
        (issue) => Either.ofLeft(issue),
        (restoredFleetReports) =>
            decodedRuns.flatMap(
                (issue) => Either.ofLeft(issue),
                (restoredRuns) =>
                    decodedDistributedRuns.mapRight((restoredDistributedRuns) => ({
                        runs: restoredRuns,
                        distributedRuns: restoredDistributedRuns,
                        fleetReports: restoredFleetReports
                    }))
            )
    );
}

function toFleetReportsIssueText(refusal: ControlFleetRunReportCollectionRefusal): string {
    const issue = refusal.issues[0];
    return `fleetReports${issue?.path.slice(1) ?? ''}: ${issue?.message ?? 'invalid'}`;
}

/** The run decoder keeps the collections; a completed run's index entry is decoded beside them. */
function decodePersistedControlRun(value: unknown): Either<string, ControlRunSnapshot> {
    const completion = isJsonRecordValue(value) ? value.completion : undefined;
    return decodeControlRunSnapshot(value).flatMap(
        (issue) => Either.ofLeft(issue),
        (run) =>
            completion === undefined
                ? Either.ofRight(run)
                : decodeControlRunCompletion(completion).mapRight((decoded) => ({ ...run, completion: decoded }))
    );
}
