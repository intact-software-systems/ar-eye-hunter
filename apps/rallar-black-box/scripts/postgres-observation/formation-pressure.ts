import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { HeartbeatDelay } from './heartbeat/heartbeat-delay.ts';
import { replayClosingStalls } from './replay-closing-stalls.ts';

// Round the prior 18.846 s median up to whole seconds. The harness still reads with its real deadline.
export const FORMATION_PRESSURE_MS = 19000;
// The delayed control observed 12 extra GETs per browser and at most 45 browsers per API.
const REPLAYS_PER_GET = 12;
const FORMATION_LOAD_LIMIT = 45 * REPLAYS_PER_GET;
interface FormationBounds {
    readonly limit: number;
    readonly concurrency: number;
}

interface Treatment {
    readonly directory: string;
    readonly storage: string;
    readonly mode: 'delay' | 'load' | 'paired' | 'sustained' | 'stalls';
    readonly heartbeatDelay?: HeartbeatDelay;
    readonly thirdReplica?: boolean;
}

export function readFormationPressure(env: NodeJS.ProcessEnv): Treatment['mode'] | undefined {
    HeartbeatDelay.forReplica(env);
    const value = env.RALLAR_BLACK_BOX_FORMATION_PRESSURE;
    if (value === undefined) {
        return;
    }
    if (
        (value !== '1' && value !== 'load' && value !== 'paired' && value !== 'sustained' && value !== 'stalls') ||
        env.RALLAR_BLACK_BOX_SCHEDULING_DELAY !== 'dispatch-control' ||
        env.RALLAR_BLACK_BOX_GROUP_READ_REPLAY !== undefined || env.RALLAR_BLACK_BOX_WRITE_PRESSURE !== undefined ||
        env.RALLAR_BLACK_BOX_RTC_RESERVE !== undefined ||
        env.RALLAR_BLACK_BOX_RETRY_REPLAY !== undefined || env.RALLAR_BLACK_BOX_ANSWER_DELAY !== undefined
    ) {
        throw new Error('Formation pressure requires isolated dispatch-control');
    }
    return value === '1' ? 'delay' : value;
}

export function formationLoadBounds(mode: Treatment['mode'] | undefined): FormationBounds {
    const sustained = mode === 'sustained' || mode === 'stalls';
    const requested = process.env.RALLAR_BLACK_BOX_FORMATION_CONCURRENCY;
    if (requested !== undefined && (!sustained || requested !== '540')) {
        throw new Error('High formation concurrency requires sustained replay with a 540 read cap');
    }
    // Budget twelve rounds for 45 callers, bounded per API.
    return {
        limit: sustained ? 12 * FORMATION_LOAD_LIMIT : FORMATION_LOAD_LIMIT,
        concurrency: requested ? FORMATION_LOAD_LIMIT : 120
    };
}

interface ApiOptions {
    fetch(request: Request, server: object): Response | Promise<Response>;
}

declare const Bun: { serve(options: ApiOptions): object; };

export function installFormationPressure(
    directory: string,
    storage: string,
    mode: Treatment['mode']
): HeartbeatDelay | undefined {
    const heartbeatDelay = HeartbeatDelay.forReplica(process.env);
    const serve = Bun.serve;
    Bun.serve = function (options) {
        applyFormationPressure(options, {
            directory,
            storage,
            mode,
            heartbeatDelay,
            thirdReplica: !!process.env.RALLAR_API_BASE_URL &&
                process.env.RALLAR_API_BASE_URL === process.env.VITE_RALLAR_API_BASE_URL_C
        });
        return serve.call(this, options);
    };
    return heartbeatDelay;
}

export function applyFormationPressure(
    host: ApiOptions,
    { directory, storage, mode, thirdReplica, heartbeatDelay }: Treatment
): void {
    const bounds = formationLoadBounds(mode);
    const path = join(directory, 'formation-pressure.jsonl');
    const marker = join(storage, 'formation-pressure-start.json');
    const loadPath = mode === 'load' || mode === 'delay' ? path : join(directory, 'formation-load.jsonl');
    for (const journal of new Set([path, loadPath])) {
        writeFileSync(journal, '', { mode: 0o600, flag: 'wx' });
    }
    const original = host.fetch.bind(host);
    const load = new FormationLoad(loadPath, bounds, heartbeatDelay);
    let expires: number | undefined;
    let ordinal = 0;
    let pending = 0;
    host.fetch = function (request, server) {
        const selected = request.method === 'GET' &&
            /^\/api\/state\/apps\/[^/]+\/workspaces\/[^/]+\/groups\/[^/]+\/formation$/.test(
                new URL(request.url).pathname
            ) && existsSync(marker);
        const response = original(request, server);
        if (!selected) {
            return response;
        }
        if (expires === undefined) {
            expires = Date.now() + 30000;
            if (mode === 'stalls' && thirdReplica) {
                replayClosingStalls(directory);
            }
        }
        if (Date.now() >= expires || pending >= 512) {
            return response;
        }
        if (mode !== 'delay') {
            // Invoke the original local handler directly. No network forwarding, no
            // recursive duplication and no dependency on the caller's cancellation.
            const { url, headers } = request;
            const count = mode === 'paired' ? 1 : REPLAYS_PER_GET;
            load.enqueue(() => original(new Request(url, { headers }), server), expires, count);
        }
        if (mode === 'load') {
            return response;
        }
        pending++;
        return Promise.resolve(response).then(async (value) => {
            await delayFormationResponse(path, ++ordinal, request.signal);
            return value;
        }).finally(() => {
            pending--;
        });
    };
}

async function delayFormationResponse(path: string, ordinal: number, signal: AbortSignal): Promise<void> {
    function record(kind: 'started' | 'released') {
        appendFileSync(
            path,
            JSON.stringify({
                kind,
                ordinal,
                atEpochMs: Date.now(),
                delayMs: FORMATION_PRESSURE_MS,
                aborted: signal.aborted
            }) + '\n'
        );
    }
    record('started');
    await new Promise((resolve) => setTimeout(resolve, FORMATION_PRESSURE_MS));
    record('released');
}

class FormationLoad {
    private readonly path: string;
    private readonly queue: (() => Response | Promise<Response>)[] = [];
    private active = 0;
    private ordinal = 0;

    private readonly bounds: FormationBounds;
    private readonly heartbeatDelay?: HeartbeatDelay;
    constructor(path: string, bounds: FormationBounds, heartbeatDelay?: HeartbeatDelay) {
        this.heartbeatDelay = heartbeatDelay;
        this.bounds = bounds;
        this.path = path;
    }

    enqueue(read: () => Response | Promise<Response>, expires: number, requested: number): void {
        const count = Math.min(requested, this.bounds.limit - this.ordinal - this.queue.length);
        for (let index = 0; index < count; index++) {
            this.queue.push(read);
        }
        while (this.queue.length && this.active < this.bounds.concurrency) {
            void this.run(expires);
        }
    }

    private async run(expires: number): Promise<void> {
        this.active++;
        try {
            while (this.queue.length) {
                if (Date.now() >= expires) {
                    this.queue.length = 0;
                    return;
                }
                const read = this.queue.shift();
                if (!read) {
                    return;
                }
                const ordinal = ++this.ordinal;
                this.record('started', ordinal, null);
                let status = 0;
                try {
                    const response = await read();
                    await response.arrayBuffer();
                    status = response.status;
                }
                catch {
                    // Only record the failure status. Thrown errors can include sensitive URLs.
                }
                this.record('released', ordinal, status);
            }
        }
        finally {
            this.active--;
        }
    }

    private record(kind: 'started' | 'released', ordinal: number, status: number | null): void {
        const atEpochMs = Date.now();
        if (kind === 'started' && ordinal === 1) {
            this.heartbeatDelay?.arm(atEpochMs);
        }
        appendFileSync(this.path, JSON.stringify({ kind, ordinal, atEpochMs, status }) + '\n');
    }
}
