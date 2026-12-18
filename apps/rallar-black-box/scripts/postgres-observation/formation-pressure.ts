import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Round the prior 18.846 s median up to whole seconds. The harness still reads with its real deadline.
export const FORMATION_PRESSURE_MS = 19000;

export function readFormationPressure(env: NodeJS.ProcessEnv): boolean {
    if (env.RALLAR_BLACK_BOX_FORMATION_PRESSURE === undefined) {
        return false;
    }
    if (
        env.RALLAR_BLACK_BOX_FORMATION_PRESSURE !== '1' ||
        env.RALLAR_BLACK_BOX_SCHEDULING_DELAY !== 'dispatch-control' ||
        env.RALLAR_BLACK_BOX_GROUP_READ_REPLAY !== undefined || env.RALLAR_BLACK_BOX_WRITE_PRESSURE !== undefined ||
        env.RALLAR_BLACK_BOX_RETRY_REPLAY !== undefined || env.RALLAR_BLACK_BOX_ANSWER_DELAY !== undefined
    ) {
        throw new Error('Formation pressure requires isolated dispatch-control');
    }
    return true;
}

interface ApiOptions {
    fetch(request: Request, server: object): Response | Promise<Response>;
}

declare const Bun: { serve(options: ApiOptions): object; };

export function installFormationPressure(directory: string, storage: string): void {
    const serve = Bun.serve;
    Bun.serve = function (options) {
        applyFormationPressure(options, directory, storage);
        return serve.call(this, options);
    };
}

// Delay after the real handler returns. The hold models observed response latency,
// without stalling the event loop or changing PostgreSQL processing.
export function applyFormationPressure(host: ApiOptions, directory: string, storage: string): void {
    const path = join(directory, 'formation-pressure.jsonl');
    const marker = join(storage, 'formation-pressure-start.json');
    writeFileSync(path, '', { mode: 0o600, flag: 'wx' });
    const original = host.fetch;
    let expires: number | undefined;
    let ordinal = 0;
    let pending = 0;
    host.fetch = function (request, server) {
        const selected = request.method === 'GET' &&
            /^\/api\/state\/apps\/[^/]+\/workspaces\/[^/]+\/groups\/[^/]+\/formation$/.test(
                new URL(request.url).pathname
            ) && existsSync(marker);
        const response = original.call(this, request, server);
        if (!selected) {
            return response;
        }
        expires ??= Date.now() + 30000;
        if (Date.now() >= expires || pending >= 512) {
            return response;
        }
        pending++;
        return Promise.resolve(response).then(async (value) => {
            const current = ++ordinal;
            function record(kind: 'started' | 'released') {
                appendFileSync(
                    path,
                    JSON.stringify({
                        kind,
                        ordinal: current,
                        atEpochMs: Date.now(),
                        delayMs: FORMATION_PRESSURE_MS,
                        aborted: request.signal.aborted
                    }) + '\n'
                );
            }
            record('started');
            await new Promise((resolve) => setTimeout(resolve, FORMATION_PRESSURE_MS));
            record('released');
            return value;
        }).finally(() => {
            pending--;
        });
    };
}
