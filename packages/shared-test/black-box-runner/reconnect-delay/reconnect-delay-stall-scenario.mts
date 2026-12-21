import { readFile } from 'node:fs/promises';

import { API_CREATE_WS_PATH, toApiWsUrl } from '@shared/websocket/to-api-ws-url.ts';

import type { ManagedApiServerPlan } from '../managed-api/with-managed-api-server-plans.mts';
import { ApiV1RtcTopologyProofApi } from '../topology-replay/api-v1-rtc-topology-proof-api.mts';
import type { ReconnectDelayConstants } from './compute-reconnect-delay-record.ts';
import {
    computeReconnectDelayStallProcess,
    type ReconnectDelayStallProcess,
    type ReconnectDelayStallWindow
} from './compute-reconnect-delay-stall-record.ts';
import { decodeReconnectProcessEvent, type ReconnectProcessEvent } from './decode-reconnect-process-event.ts';

export interface ReconnectDelayStallScenarioInput {
    readonly runId: string;
    readonly constants: ReconnectDelayConstants;
    readonly plans: readonly ManagedApiServerPlan[];
    /** The run database's container, paused for `stallMs` with `docker pause`. */
    readonly container: string;
    readonly stallMs: number;
    readonly toEventsFile: (port: number) => string;
}

export interface ReconnectDelayStallRecord {
    readonly version: 1;
    readonly case: 'stall';
    readonly runId: string;
    readonly constants: ReconnectDelayConstants;
    readonly stallTargetMs: number;
    /** When `docker pause` was issued; the window's pause is when it returned. */
    readonly pauseIssuedAtEpochMs: number;
    /** When `docker unpause` returned. */
    readonly unpauseReturnedAtEpochMs: number;
    readonly window: ReconnectDelayStallWindow;
    readonly clientSocket: ReconnectDelayStallClientSocket;
    readonly processes: readonly ReconnectDelayStallProcess[];
}

/** The one client socket, on the process at `SOCKET_INDEX`, as the client saw it. */
export interface ReconnectDelayStallClientSocket {
    readonly port: number;
    readonly sessionId: string;
    readonly openedAtEpochMs: number;
    readonly closes: readonly Readonly<{ atEpochMs: number; code: number; reason: string; }>[];
    /** Whether it was still open when the observation ended. */
    readonly openAtObservationEnd: boolean;
}

type AnsweredRenewal = Extract<ReconnectProcessEvent, { kind: 'renewal-answered'; }>;

const RENEWAL_WAIT_SLACK_MS = 15_000;
/** The pause lands this long before the next heartbeat is due, so a renewal is sent into the stall. */
const PAUSE_LEAD_MS = 1_000;
/** Index 0 issues the ticket; the socket upgrades on index 1, as the other cases' old owner. */
const SOCKET_INDEX = 1;
const SOCKET_TIMEOUT_MS = 15_000;

/**
 * Stalls the database for every API process at once, after each has an answered renewal, then watches for lease
 * + margin + survivor poll after the unpause: renewals around the stall, lease-loss shutdowns, the client socket on
 * one process, log errors.
 */
export async function runReconnectDelayStallScenario(
    input: ReconnectDelayStallScenarioInput
): Promise<ReconnectDelayStallRecord> {
    const socket = await openStallClientSocket(input);
    try {
        return await measureStall(input, socket);
    }
    finally {
        socket.socket.close(1000, 'measurement-complete');
    }
}

interface StallClientSocket {
    readonly socket: WebSocket;
    readonly port: number;
    readonly sessionId: string;
    readonly openedAtEpochMs: number;
    readonly closes: Readonly<{ atEpochMs: number; code: number; reason: string; }>[];
}

async function openStallClientSocket(input: ReconnectDelayStallScenarioInput): Promise<StallClientSocket> {
    const [ticketing, socketPlan] = [input.plans[0], input.plans[SOCKET_INDEX]];
    if (ticketing === undefined || socketPlan === undefined) {
        throw new Error('The stall measurement needs a ticketing process and a socket process');
    }
    const api = new ApiV1RtcTopologyProofApi({
        alice: { username: 'alice', password: 'secret' },
        bob: { username: 'bob', password: 'secret' },
        admin: { username: 'admin', password: 'admin' }
    });
    const wsBaseUrl = socketPlan.baseUrl.replace(/^http/, 'ws');
    const session = await api.login({
        label: 'stalled-session',
        principal: 'alice',
        apiBaseUrl: ticketing.baseUrl,
        wsBaseUrl
    });
    const socket = new WebSocket(toApiWsUrl({
        wsBaseUrl,
        createWsPath: API_CREATE_WS_PATH,
        sessionId: session.sessionId,
        ticket: await api.issueWebSocketTicket(session),
        scope: { applicationId: 'reconnect-delay', workspaceId: input.runId }
    }));
    const closes: StallClientSocket['closes'] = [];
    socket.addEventListener('close', (event) => {
        closes.push({ atEpochMs: Date.now(), code: event.code, reason: event.reason });
    });
    await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('The stall client socket did not open')), SOCKET_TIMEOUT_MS);
        socket.addEventListener('open', () => {
            clearTimeout(timeout);
            resolve();
        });
        socket.addEventListener('close', (event) => {
            clearTimeout(timeout);
            reject(new Error(`The stall client socket closed with ${event.code}`));
        });
    });
    return { socket, port: socketPlan.port, sessionId: session.sessionId, openedAtEpochMs: Date.now(), closes };
}

async function measureStall(
    input: ReconnectDelayStallScenarioInput,
    client: StallClientSocket
): Promise<ReconnectDelayStallRecord> {
    const { heartbeatIntervalMs, leaseDurationMs, lapseMarginMs, survivorPollIntervalMs } = input.constants;
    const lastSentAtEpochMs = await waitForEveryRenewal(input, heartbeatIntervalMs + RENEWAL_WAIT_SLACK_MS);
    let pauseAtEpochMs = lastSentAtEpochMs + heartbeatIntervalMs - PAUSE_LEAD_MS;
    while (pauseAtEpochMs < Date.now()) {
        pauseAtEpochMs += heartbeatIntervalMs;
    }
    await Bun.sleep(pauseAtEpochMs - Date.now());
    const pauseIssuedAtEpochMs = Date.now();
    await runDocker(['pause', input.container]);
    const pausedAtEpochMs = Date.now();
    await Bun.sleep(input.stallMs);
    const unpausedAtEpochMs = Date.now();
    await runDocker(['unpause', input.container]);
    const unpauseReturnedAtEpochMs = Date.now();
    await Bun.sleep(leaseDurationMs + lapseMarginMs + survivorPollIntervalMs);
    const window = { pausedAtEpochMs, unpausedAtEpochMs, observedUntilEpochMs: Date.now() };
    const processes = await Promise.all(input.plans.map(async (plan) =>
        computeReconnectDelayStallProcess({
            port: plan.port,
            window,
            events: await readProcessEvents(input.toEventsFile(plan.port)),
            logText: await readFile(plan.logPath, 'utf8')
        })
    ));
    return {
        version: 1,
        case: 'stall',
        runId: input.runId,
        constants: input.constants,
        stallTargetMs: input.stallMs,
        pauseIssuedAtEpochMs,
        unpauseReturnedAtEpochMs,
        window,
        clientSocket: {
            port: client.port,
            sessionId: client.sessionId,
            openedAtEpochMs: client.openedAtEpochMs,
            closes: [...client.closes],
            openAtObservationEnd: client.socket.readyState === WebSocket.OPEN
        },
        processes
    };
}

/** Answers the latest send time among each process's first answered renewal. */
async function waitForEveryRenewal(input: ReconnectDelayStallScenarioInput, timeoutMs: number): Promise<number> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const firsts = await Promise.all(
            input.plans.map(async (plan) =>
                (await readProcessEvents(input.toEventsFile(plan.port))).find((event): event is AnsweredRenewal =>
                    event.kind === 'renewal-answered'
                )
            )
        );
        const answered = firsts.filter((event) => event !== undefined);
        if (answered.length === firsts.length) {
            return Math.max(...answered.map((event) => event.sentAtEpochMs));
        }
        if (Date.now() >= deadline) {
            throw new Error(`Timed out after ${timeoutMs} ms waiting for every API process to renew its lease`);
        }
        await Bun.sleep(100);
    }
}

async function runDocker(args: readonly string[]): Promise<void> {
    const child = Bun.spawn({ cmd: ['docker', ...args], stdout: 'ignore', stderr: 'inherit' });
    const code = await child.exited;
    if (code !== 0) {
        throw new Error(`docker ${args.join(' ')} exited with ${code}`);
    }
}

async function readProcessEvents(path: string): Promise<readonly ReconnectProcessEvent[]> {
    const text = await readFile(path, 'utf8').catch(() => '');
    return text.split('\n').filter((line) => line.length > 0).map((line) =>
        decodeReconnectProcessEvent(line).fold((error) => {
            throw error;
        }, (event) => event)
    );
}
