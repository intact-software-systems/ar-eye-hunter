import {
    spawn,
    spawnSync,
    type ChildProcess
} from 'node:child_process';
import {
    appendFileSync,
    mkdirSync,
    writeFileSync
} from 'node:fs';
import { constants } from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

import { observedHealthShutdown } from './postgres-observation/topology-health/observed-health-shutdown.ts';
import { readRestartC } from './postgres-observation/topology-health/renewal-hold.ts';
import { toRecordedReplicaLinkChange } from './to-recorded-replica-link-change.ts';
import { toSafeApiTimingRecord } from './to-safe-api-timing-record.ts';

const MAX_LINE_BYTES = 65_536;

namespace FullStackApiTimingCapture {
    export interface EffectiveFlagsDto {
        readonly timingLogs: boolean;
        readonly appInboxPhaseTiming: boolean;
    }

    export interface Summary {
        readonly sourceCommit: string | null;
        readonly apiEntry: string | null;
        readonly effectiveFlags: EffectiveFlagsDto;
        readonly durableRequestCompletion: 'unverified';
        retainedRecords: number;
        rejectedLines: number;
        oversizedLines: number;
        trailingPartial: boolean;
        stdoutEof: boolean;
        stderrBytes: number;
        childExitCode: number | null;
        childSignal: NodeJS.Signals | null;
        childFailure: 'spawn' | null;
        childErrorCode: string | null;
        requestedSignal: NodeJS.Signals | null;
        cleanup: 'not-started' | 'running' | 'reaped' | 'killed-and-reaped';
        captureFailure: 'record-write' | 'summary-write' | 'stdout-read' | 'stderr-read' | 'restart-write' | null;
        observation: 'missing' | 'partial' | 'stream-complete';
    }
}

class FullStackApiTimingCapture {
    private readonly recordsPath: string;
    private readonly linkChangesPath: string;
    private readonly summaryPath: string;
    private readonly summary: FullStackApiTimingCapture.Summary;
    private readonly decoder = new StringDecoder('utf8');
    private pending = '';
    private discardingOversizedLine = false;
    private child: ChildProcess | undefined;
    private killTimeout: ReturnType<typeof setTimeout> | undefined;
    private forcedKill = false;

    constructor(
        directory: string,
        apiArguments: readonly string[],
        effectiveFlags: FullStackApiTimingCapture.EffectiveFlagsDto
    ) {
        this.recordsPath = path.join(directory, 'api-setup-timing.jsonl');
        this.linkChangesPath = path.join(directory, 'replica-links.jsonl');
        this.summaryPath = path.join(directory, 'api-setup-timing-summary.json');
        const commit = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
        this.summary = {
            sourceCommit: commit.status === 0 && /^[a-f0-9]{40}$/.test(commit.stdout.trim())
                ? commit.stdout.trim()
                : null,
            apiEntry: apiArguments.includes('apps/api-v1/src/main.ts') ? 'apps/api-v1/src/main.ts' : null,
            effectiveFlags,
            durableRequestCompletion: 'unverified',
            retainedRecords: 0,
            rejectedLines: 0,
            oversizedLines: 0,
            trailingPartial: false,
            stdoutEof: false,
            stderrBytes: 0,
            childExitCode: null,
            childSignal: null,
            childFailure: null,
            childErrorCode: null,
            requestedSignal: null,
            cleanup: 'not-started',
            captureFailure: null,
            observation: 'partial'
        };
        mkdirSync(directory, { recursive: true });
        // A caller owns a fresh recorder directory. Never replace evidence from another invocation.
        writeFileSync(this.summaryPath, JSON.stringify(this.summary, null, 2), { flag: 'wx', mode: 0o600 });
        writeFileSync(this.recordsPath, '', { flag: 'wx', mode: 0o600 });
    }

    async start(apiArguments: readonly string[], previousCloseAtEpochMs?: number): Promise<number> {
        const [executable, ...argumentsToApi] = apiArguments;
        const env = { ...process.env };
        const directory = path.dirname(this.recordsPath);
        if (previousCloseAtEpochMs !== undefined) {
            delete env.RALLAR_BLACK_BOX_RESTART_C;
            env.RALLAR_BLACK_BOX_STORAGE_DIR = path.dirname(directory);
            env.RALLAR_BLACK_BOX_POOL_DIR = directory;
        }
        const child = spawn(executable, argumentsToApi, { env, stdio: ['ignore', 'pipe', 'pipe'] });
        this.child = child;
        const onSigint = () => this.stop('SIGINT');
        const onSigterm = () => this.stop('SIGTERM');
        process.on('SIGINT', onSigint);
        process.on('SIGTERM', onSigterm);
        child.once('spawn', () => {
            if (previousCloseAtEpochMs !== undefined) {
                this.recordRestart(directory, previousCloseAtEpochMs);
            }
            this.summary.cleanup = 'running';
            this.writeSummary();
        });
        child.once('error', (error: NodeJS.ErrnoException) => {
            this.summary.childFailure = 'spawn';
            this.summary.childErrorCode = typeof error.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(error.code)
                ? error.code
                : null;
        });
        child.stdout.on('data', (chunk: Buffer) => this.appendStdout(this.decoder.write(chunk)));
        child.stderr.on('data', (chunk: Buffer) => {
            this.summary.stderrBytes += chunk.length;
        });
        child.stdout.once('end', () => {
            this.appendStdout(this.decoder.end());
            this.summary.stdoutEof = true;
        });
        child.stdout.once('error', () => this.recordCaptureFailure('stdout-read'));
        child.stderr.once('error', () => this.recordCaptureFailure('stderr-read'));
        return await new Promise<number>((resolve) => {
            child.once('close', (code, signal) => {
                process.removeListener('SIGINT', onSigint);
                process.removeListener('SIGTERM', onSigterm);
                clearTimeout(this.killTimeout);
                resolve(this.finish(code, signal));
            });
        });
    }

    private recordRestart(directory: string, previousCloseAtEpochMs: number): void {
        try {
            writeFileSync(
                path.join(directory, 'restart.json'),
                JSON.stringify({
                    previousCloseAtEpochMs,
                    spawnAtEpochMs: Date.now()
                }),
                { flag: 'wx', mode: 0o600 }
            );
        }
        catch {
            this.recordCaptureFailure('restart-write');
            this.stop('SIGTERM');
        }
    }

    get stoppedByParent(): boolean {
        return this.summary.requestedSignal !== null;
    }

    private stop(signal: NodeJS.Signals): void {
        if (this.summary.requestedSignal !== null) {
            return;
        }
        this.summary.requestedSignal = signal;
        this.child?.kill(signal);
        this.killTimeout = setTimeout(() => {
            this.forcedKill = this.child?.kill('SIGKILL') === true;
        }, 3_000);
        this.writeSummary();
    }

    private appendStdout(chunk: string): void {
        for (const segment of chunk.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
            const terminated = segment.endsWith('\n');
            if (this.discardingOversizedLine) {
                this.discardingOversizedLine = !terminated;
                continue;
            }
            this.pending += segment;
            if (Buffer.byteLength(this.pending) > MAX_LINE_BYTES) {
                this.summary.oversizedLines += 1;
                this.summary.rejectedLines += 1;
                this.pending = '';
                this.discardingOversizedLine = !terminated;
                continue;
            }
            if (terminated) {
                this.appendTimingRecord(this.pending);
                this.pending = '';
            }
        }
    }

    private appendTimingRecord(line: string): void {
        const linkChange = toRecordedReplicaLinkChange(line, Date.now());
        const record = linkChange ?? toSafeApiTimingRecord(line);
        if (record === undefined) {
            this.summary.rejectedLines += 1;
            return;
        }
        if (this.summary.captureFailure !== null) {
            return;
        }
        try {
            if (linkChange !== undefined) {
                appendFileSync(this.linkChangesPath, JSON.stringify(record) + '\n', { mode: 0o600 });
                return;
            }
            appendFileSync(this.recordsPath, JSON.stringify(record) + '\n');
            this.summary.retainedRecords += 1;
        }
        catch {
            this.recordCaptureFailure('record-write');
        }
    }

    private finish(code: number | null, signal: NodeJS.Signals | null): number {
        this.summary.childExitCode = this.summary.childFailure === 'spawn' ? null : code;
        this.summary.childSignal = signal;
        this.summary.trailingPartial = this.pending.length > 0 || this.discardingOversizedLine;
        this.summary.cleanup = 'reaped';
        if (this.summary.childFailure === 'spawn') {
            this.summary.cleanup = 'not-started';
        }
        else if (this.forcedKill) {
            this.summary.cleanup = 'killed-and-reaped';
        }
        this.summary.observation = 'partial';
        const completeStream = this.summary.captureFailure === null && this.summary.stdoutEof &&
            !this.summary.trailingPartial && this.summary.rejectedLines === 0 && code === 0 && signal === null;
        if (completeStream) {
            this.summary.observation = 'missing';
            if (this.summary.retainedRecords > 0) {
                this.summary.observation = 'stream-complete';
            }
        }
        this.writeSummary();
        if (this.summary.childFailure === 'spawn') {
            return 1;
        }
        if (signal !== null) {
            return 128 + constants.signals[signal];
        }
        if (code !== null && code !== 0) {
            return code;
        }
        return Number(this.summary.captureFailure !== null);
    }

    private writeSummary(): void {
        try {
            writeFileSync(this.summaryPath, JSON.stringify(this.summary, null, 2));
        }
        catch {
            this.recordCaptureFailure('summary-write');
        }
    }

    private recordCaptureFailure(failure: NonNullable<FullStackApiTimingCapture.Summary['captureFailure']>): void {
        if (this.summary.captureFailure === null) {
            this.summary.captureFailure = failure;
            process.stderr.write(`API timing capture failed: ${failure}\n`);
        }
    }
}

async function startFullStackApiWithTiming(): Promise<void> {
    const [directory, separator, ...apiArguments] = process.argv.slice(2);
    const timingLogs = process.env.RALLAR_TIMING_LOGS;
    const appInboxPhaseTiming = process.env.RALLAR_APP_INBOX_PHASE_TIMING;
    if (
        !directory || !path.isAbsolute(directory) || separator !== '--' || apiArguments.length === 0 ||
        timingLogs !== 'true' || (appInboxPhaseTiming !== 'true' && appInboxPhaseTiming !== 'false')
    ) {
        process.stderr.write('API timing capture failed: configuration\n');
        process.exitCode = 1;
        return;
    }
    try {
        const restart = readRestartC(process.env) &&
            process.env.RALLAR_API_BASE_URL === process.env.VITE_RALLAR_API_BASE_URL_C;
        const flags = {
            timingLogs: timingLogs === 'true',
            appInboxPhaseTiming: appInboxPhaseTiming === 'true'
        };
        const capture = new FullStackApiTimingCapture(directory, apiArguments, flags);
        const startedAt = Date.now();
        const exit = await capture.start(apiArguments);
        const closedAt = Date.now();
        process.exitCode = exit;
        if (
            restart && exit === 0 && !capture.stoppedByParent && observedHealthShutdown(directory, startedAt, closedAt)
        ) {
            const next = path.join(path.dirname(directory), 'restart', path.basename(directory));
            const replacement = new FullStackApiTimingCapture(next, apiArguments, flags);
            process.exitCode = await replacement.start(apiArguments, closedAt);
        }
    }
    catch {
        process.stderr.write('API timing capture failed: initialization\n');
        process.exitCode = 1;
    }
}

await startFullStackApiWithTiming();
