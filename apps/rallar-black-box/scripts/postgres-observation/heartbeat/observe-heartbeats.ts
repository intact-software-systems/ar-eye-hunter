import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { toSafeApiTimingRecord } from '../../to-safe-api-timing-record.ts';

interface Host {
    readonly port?: number;
    fetch(request: Request, server: object): Response | Promise<Response>;
}
declare const Bun: { serve(options: Host): object; };

type BeforeHandler = (atEpochMs: number) => Promise<void> | undefined;
type Phase = (operation: string, durationMs: number) => void;
const heartbeat = new AsyncLocalStorage<Phase>();

// Capture on driver start. Pool completion can run in another request's context.
export function bindHeartbeatQuery(): Phase | undefined {
    return heartbeat.getStore();
}

export function observeHeartbeatTiming(message: string): void {
    const phase = heartbeat.getStore();
    if (!phase || !message.includes('app-inbox')) {
        return;
    }
    const record = toSafeApiTimingRecord(message);
    if (!record) {
        return;
    }
    const { component, operation, durationMs } = record;
    if (
        component === 'app-inbox' && operation === 'enqueueAndWaitForResult' ||
        component === 'app-inbox-phase' && ['enqueue', 'read-result', 'wait-completion'].includes(operation)
    ) {
        phase(operation, durationMs);
    }
}

/** Observes the server on `apiPort` alone: the process opens another one for its replica links. */
export function installHeartbeatObservation(directory: string, apiPort: number, beforeHandler?: BeforeHandler): void {
    const log = console.info;
    console.info = (...messages) => {
        log(...messages);
        if (typeof messages[0] === 'string') {
            observeHeartbeatTiming(messages[0]);
        }
    };
    const serve = Bun.serve;
    Bun.serve = function (options) {
        if (options.port === apiPort) {
            applyHeartbeatObservation(options, directory, beforeHandler);
        }
        return serve.call(this, options);
    };
}

export function applyHeartbeatObservation(host: Host, directory: string, beforeHandler?: BeforeHandler): void {
    const path = join(directory, 'heartbeat.jsonl');
    writeFileSync(path, '', { flag: 'wx', mode: 0o600 });
    const fetch = host.fetch.bind(host);
    let next = 0;
    host.fetch = function (request, server) {
        const match = request.method === 'POST' &&
            /^\/api\/state\/apps\/[^/]+\/workspaces\/[^/]+\/(groups\/[^/]+|clients\/[^/]+\/instances\/[^/]+)\/sessions\/[^/]+\/heartbeat\/requests\/[^/]+$/
                .exec(new URL(request.url).pathname);
        if (!match) {
            return fetch(request, server);
        }
        const scope = match[1].startsWith('groups/') ? 'group' : 'session';
        const ordinal = ++next;
        const start = performance.now();
        const atEpochMs = Date.now();
        let finished = false;
        function record(event: object) {
            appendFileSync(path, JSON.stringify({ ordinal, atEpochMs: Date.now(), ...event }) + '\n');
        }
        const phase: Phase = (operation, durationMs) => {
            if (!finished) {
                record({ kind: 'phase', operation, durationMs });
            }
        };
        record({ kind: 'started', scope, atEpochMs });
        return heartbeat.run(phase, async () => {
            let status = 0;
            try {
                const pauseStart = performance.now();
                const pause = beforeHandler?.(atEpochMs);
                if (pause) {
                    record({ kind: 'selected' });
                    await pause;
                    phase('before-handler', performance.now() - pauseStart);
                }
                const response = await fetch(request, server);
                status = response.status;
                return response;
            }
            finally {
                finished = true;
                record({
                    kind: 'finished',
                    durationMs: performance.now() - start,
                    aborted: request.signal.aborted,
                    status
                });
            }
        });
    };
}
