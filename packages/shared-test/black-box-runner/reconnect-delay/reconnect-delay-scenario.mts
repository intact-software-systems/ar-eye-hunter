import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import type {
    ManagedApiServerLifecycleControls,
    ManagedApiServerPlan
} from '../managed-api/with-managed-api-server-plans.mts';
import { ApiV1RtcTopologyProofApi, type ProofSession } from '../topology-replay/api-v1-rtc-topology-proof-api.mts';
import type { ReconnectHarnessEvent } from './compute-reconnect-delay-instants.ts';
import {
    computeReconnectDelayRecord,
    type ReconnectDelayCase,
    type ReconnectDelayConstants,
    type ReconnectDelayRecord
} from './compute-reconnect-delay-record.ts';
import { decodeReconnectProcessEvent, type ReconnectProcessEvent } from './decode-reconnect-process-event.ts';
import { openReconnectDelaySocket, type ReceivedReconnectFrame } from './open-reconnect-delay-socket.mts';
import { startReconnectDelayDatabasePoll, type ReconnectDelayDatabasePoll } from './reconnect-delay-database-poll.mts';

export interface ReconnectDelayScenarioInput {
    readonly case: ReconnectDelayCase;
    readonly runId: string;
    readonly constants: ReconnectDelayConstants;
    /** Gone only: the kill waits for the old process's next answered renewal and this long after it; null kills at once. */
    readonly faultOffsetTargetMs: number | null;
    /** The process that issues tickets, the old owner the session leaves, and the replica it reconnects to. */
    readonly ticketing: ManagedApiServerPlan;
    readonly old: ManagedApiServerPlan;
    readonly replacement: ManagedApiServerPlan;
    readonly controls: ManagedApiServerLifecycleControls;
    readonly sql: PSqlSql;
    /** Written to start the paused case: the old process stops renewing at its next heartbeat. */
    readonly holdFile: string;
    readonly oldProcessEventsFile: string;
}

interface ScenarioRun {
    readonly input: ReconnectDelayScenarioInput;
    readonly api: ApiV1RtcTopologyProofApi;
    readonly session: ProofSession;
    readonly scope: StateScope;
    readonly poll: ReconnectDelayDatabasePoll;
    readonly events: ReconnectHarnessEvent[];
    readonly frames: ReceivedReconnectFrame[];
}

interface HeldGeneration {
    readonly holderId: string;
    readonly generationId: string;
}

const SOCKET_TIMEOUT_MS = 15_000;
/** After the last instant awaited, so a late close or release still lands in the record. */
const TAIL_MS = 2_000;
/** How long a frozen process is watched after its resume: what it closes or shuts down lands in the record. */
const RESUMED_OBSERVATION_MS = 15_000;
/** How often the kill timing reads the old process's events: the kill lands late by at most this plus one read. */
const RENEWAL_WATCH_INTERVAL_MS = 5;

export async function runReconnectDelayScenario(input: ReconnectDelayScenarioInput): Promise<ReconnectDelayRecord> {
    const api = new ApiV1RtcTopologyProofApi({
        alice: { username: 'alice', password: 'secret' },
        bob: { username: 'bob', password: 'secret' },
        admin: { username: 'admin', password: 'admin' }
    });
    const session = await api.login({
        label: 'reconnecting-session',
        principal: 'alice',
        apiBaseUrl: input.ticketing.baseUrl,
        wsBaseUrl: input.old.baseUrl.replace(/^http/, 'ws')
    });
    const run: ScenarioRun = {
        input,
        api,
        session,
        scope: { applicationId: 'reconnect-delay', workspaceId: input.runId },
        poll: startReconnectDelayDatabasePoll(input.sql, session.sessionId),
        events: [],
        frames: []
    };
    const sockets: WebSocket[] = [];
    try {
        return await measureReconnect(run, sockets);
    }
    finally {
        sockets.forEach((socket) => socket.close(1000, 'measurement-complete'));
        await run.poll.stop();
    }
}

async function measureReconnect(run: ScenarioRun, sockets: WebSocket[]): Promise<ReconnectDelayRecord> {
    const { input, session } = run;
    const oldHeld = run.poll.waitFor((sample) => sample.holderGenerations[0], 'the old connect', SOCKET_TIMEOUT_MS);
    const oldSocket = await openSocket(run, 'old', input.old);
    sockets.push(oldSocket);
    const old = await oldHeld;
    await startFault(run, oldSocket);
    const newHeld = run.poll.waitFor(
        (sample) => sample.holderGenerations.find((held) => held.holderId !== old.holderId),
        'the new connect',
        SOCKET_TIMEOUT_MS
    );
    sockets.push(await openSocket(run, 'new', input.replacement));
    const replacement = await newHeld;
    await waitUntilSettled(run, old);
    await Bun.sleep(TAIL_MS);
    await writeReceivedFrames(run, { old: old.generationId, new: replacement.generationId });
    return computeReconnectDelayRecord({
        case: input.case,
        runId: input.runId,
        constants: input.constants,
        faultOffsetTargetMs: input.faultOffsetTargetMs,
        identities: {
            sessionId: session.sessionId,
            oldHolderId: old.holderId,
            newHolderId: replacement.holderId,
            oldGenerationId: old.generationId,
            newGenerationId: replacement.generationId
        },
        samples: run.poll.samples,
        harnessEvents: run.events,
        oldProcessEvents: await readOldProcessEvents(input.oldProcessEventsFile)
    });
}

function openSocket(run: ScenarioRun, role: 'old' | 'new', plan: ManagedApiServerPlan): Promise<WebSocket> {
    return openReconnectDelaySocket({
        api: run.api,
        session: run.session,
        scope: run.scope,
        wsBaseUrl: plan.baseUrl.replace(/^http/, 'ws'),
        role,
        events: run.events,
        frames: run.frames,
        timeoutMs: SOCKET_TIMEOUT_MS
    });
}

/**
 * Reachable: the client closes its old socket and reconnects at once. Paused: the old process withholds its next
 * renewal and the client abandons its socket without a close, as behind a broken link. Gone: the old process is killed,
 * at a set offset after an answered renewal when one is given. Frozen: the old process is stopped by SIGSTOP and the
 * client abandons its socket, which the kernel keeps established.
 */
async function startFault(run: ScenarioRun, oldSocket: WebSocket): Promise<void> {
    const { input } = run;
    if (input.case === 'reachable') {
        run.events.push({ kind: 'old-socket-close-sent', atEpochMs: Date.now(), closeCode: null });
        oldSocket.close(1000, 'reconnecting');
        return;
    }
    if (input.case === 'gone') {
        await waitForFaultOffset(input);
        run.events.push({ kind: 'fault-started', atEpochMs: Date.now(), closeCode: null });
        await input.controls.stop(input.old.port, 'crash');
        return;
    }
    if (input.case === 'frozen') {
        run.events.push({ kind: 'fault-started', atEpochMs: Date.now(), closeCode: null });
        await input.controls.suspend(input.old.port);
        return;
    }
    await writeFile(input.holdFile, '', { mode: 0o600 });
    await waitForOldProcessEvent(input, 'renewal-held', input.constants.heartbeatIntervalMs + SOCKET_TIMEOUT_MS);
}

/** Until the offset after the old process's next answered renewal; at once without an offset. */
async function waitForFaultOffset(input: ReconnectDelayScenarioInput): Promise<void> {
    if (input.faultOffsetTargetMs === null) {
        return;
    }
    const watchedFromEpochMs = Date.now();
    const deadline = watchedFromEpochMs + input.constants.heartbeatIntervalMs + SOCKET_TIMEOUT_MS;
    for (;;) {
        const renewal = (await readOldProcessEvents(input.oldProcessEventsFile)).find((event) =>
            event.kind === 'renewal-answered' && event.atEpochMs >= watchedFromEpochMs
        );
        if (renewal !== undefined) {
            await Bun.sleep(Math.max(0, renewal.atEpochMs + input.faultOffsetTargetMs - Date.now()));
            return;
        }
        if (Date.now() >= deadline) {
            throw new Error('Timed out waiting for the old process to log an answered renewal');
        }
        await Bun.sleep(RENEWAL_WATCH_INTERVAL_MS);
    }
}

/** Until the old generation's record is gone and, when paused, the old process has fenced itself. */
async function waitUntilSettled(run: ScenarioRun, old: HeldGeneration): Promise<void> {
    const { input } = run;
    const { leaseDurationMs, lapseMarginMs, survivorPollIntervalMs } = input.constants;
    const boundMs = input.case === 'reachable'
        ? SOCKET_TIMEOUT_MS
        : leaseDurationMs + lapseMarginMs + survivorPollIntervalMs + 60_000;
    await run.poll.waitFor(
        (sample) =>
            sample.holderGenerations.some((held) =>
                    held.holderId === old.holderId && held.generationId === old.generationId
                )
                ? undefined
                : true,
        'the old generation\'s release',
        boundMs
    );
    if (input.case === 'paused') {
        await waitForOldProcessEvent(input, 'health-shutdown', boundMs);
    }
    if (input.case === 'frozen') {
        run.events.push({ kind: 'old-process-resumed', atEpochMs: Date.now(), closeCode: null });
        await input.controls.resume(input.old.port);
        await Bun.sleep(RESUMED_OBSERVATION_MS);
    }
}

async function waitForOldProcessEvent(
    input: ReconnectDelayScenarioInput,
    kind: ReconnectProcessEvent['kind'],
    timeoutMs: number
): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!(await readOldProcessEvents(input.oldProcessEventsFile)).some((event) => event.kind === kind)) {
        if (Date.now() >= deadline) {
            throw new Error(`Timed out after ${timeoutMs} ms waiting for the old process to log ${kind}`);
        }
        await Bun.sleep(100);
    }
}

async function readOldProcessEvents(path: string): Promise<readonly ReconnectProcessEvent[]> {
    const text = await readFile(path, 'utf8').catch(() => '');
    return text.split('\n').filter((line) => line.length > 0).map((line) =>
        decodeReconnectProcessEvent(line).fold((error) => {
            throw error;
        }, (event) => event)
    );
}

/**
 * Every received frame, named by the generation its message id carries: `old-socket` frames after `new-socket-open`
 * reached a connection the session had already replaced. No payload is written.
 */
async function writeReceivedFrames(
    run: ScenarioRun,
    generations: Readonly<{ old: string; new: string; }>
): Promise<void> {
    const at = (kind: ReconnectHarnessEvent['kind']) =>
        run.events.find((event) => event.kind === kind)?.atEpochMs ?? null;
    const newSocketOpenAtEpochMs = at('new-socket-open');
    const resumedAtEpochMs = at('old-process-resumed');
    const frames = run.frames.map((frame) => ({
        socket: frame.role,
        atEpochMs: frame.atEpochMs,
        topicId: frame.topicId,
        forGeneration: frame.msgId.includes(generations.new)
            ? 'new'
            : frame.msgId.includes(generations.old)
            ? 'old'
            : 'neither',
        afterNewSocketOpen: newSocketOpenAtEpochMs !== null && frame.atEpochMs >= newSocketOpenAtEpochMs,
        msAfterResume: resumedAtEpochMs === null ? null : frame.atEpochMs - resumedAtEpochMs
    }));
    const staleFrames = frames.filter((frame) => frame.socket === 'old' && frame.afterNewSocketOpen);
    await writeFile(
        join(dirname(run.input.oldProcessEventsFile), 'received-frames.json'),
        JSON.stringify(
            { newSocketOpenAtEpochMs, resumedAtEpochMs, staleFrameCount: staleFrames.length, frames },
            null,
            2
        )
    );
    console.error(`reconnect-delay: ${staleFrames.length} frame(s) reached the old socket after the new socket opened`);
}
