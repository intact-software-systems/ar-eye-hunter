import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { Page } from 'playwright';
import { isApiJsonObject, type ApiJsonValue } from '../../../../packages/shared/api/api-json-value.ts';

import type { HeadlessWorkerConfig } from '../../src/headless-worker/headless-worker-config.ts';

export const agentsPerBrowser = 3;
const readLimit = 14;
const replayDelayMs = 1400;

interface Scope {
    readonly apiBaseUrl: string;
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly roomId: string;
}

// The harness verifies the disposable PostgreSQL identity before creating the marker.
export function readLocalFleetStorage(
    config: Pick<HeadlessWorkerConfig, 'spaUrl' | 'controlUrl' | 'apiBaseUrl'>
): string {
    const { RALLAR_BLACK_BOX_STORAGE_DIR: storage, RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID: identity } = process.env;
    if (
        !storage || !isAbsolute(storage) || !identity || !/^[1-9]\d*$/.test(identity) ||
        process.env.RALLAR_BLACK_BOX_API_MODE !== 'postgres' || !process.env.RALLAR_BLACK_BOX_SIGNALING_SCHEDULE ||
        process.env.RALLAR_BLACK_BOX_CLOSE_EVIDENCE_DIR !== join(storage, 'close-evidence') ||
        !/^http:\/\/127\.0\.0\.1:\d+$/.test(config.apiBaseUrl) ||
        !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(config.spaUrl) ||
        !/^ws:\/\/127\.0\.0\.1:\d+\//.test(config.controlUrl + '/')
    ) {
        throw new Error('Delay replay requires an isolated local PostgreSQL fleet');
    }
    return storage;
}

export async function delayGroupReads(page: Page, config: HeadlessWorkerConfig, agentId: string): Promise<void> {
    const storage = readLocalFleetStorage(config);
    const replay = new GroupReadReplay(config, storage, agentId);
    await page.route('**/api/state/apps/**/workspaces/**/groups/**', async (route) => {
        const request = route.request();
        await replay.beforeRequest(new URL(request.url()), request.method());
        await route.continue();
    });
}

export class GroupReadReplay {
    private remaining = readLimit;
    private readonly requestedMs: number;
    private readonly marker: string;
    private readonly file: string;
    private readonly endpoint: string;

    constructor(scope: Scope, storage: string, agentId: string) {
        const { apiBaseUrl, applicationId, workspaceId, roomId } = scope;
        const match = /^controller-(0[1-9]|[1-6]\d|7[0-5])$/.exec(agentId);
        if (!match || !applicationId || !workspaceId || !roomId) {
            throw new Error('Group read replay requires a local API, controller and scoped room');
        }
        this.endpoint = apiBaseUrl + '/api/state/apps/' + encodeURIComponent(applicationId) + '/workspaces/' +
            encodeURIComponent(workspaceId) + '/groups/' + encodeURIComponent(roomId);
        this.requestedMs = Number(match[1]) % agentsPerBrowser === 1 ? replayDelayMs : 0;
        this.marker = join(storage, 'group-replay-start');
        this.file = join(storage, 'group-reads-' + agentId + '.jsonl');
        writeFileSync(this.file, '', { flag: 'wx', mode: 0o600 });
    }

    async beforeRequest(url: URL, method: string): Promise<void> {
        if (
            method !== 'GET' || url.origin + url.pathname !== this.endpoint ||
            !url.searchParams.has('minGroupRevision') ||
            !url.searchParams.has('minPresenceRevision') || this.remaining === 0 || !existsSync(this.marker)
        ) {
            return;
        }
        this.remaining--;
        const atEpochMs = Date.now();
        const start = performance.now();
        const requestedMs = this.requestedMs;
        if (requestedMs) {
            await new Promise((resolve) => setTimeout(resolve, requestedMs));
        }
        const heldMs = requestedMs ? performance.now() - start : 0;
        appendFileSync(this.file, JSON.stringify({ atEpochMs, requestedMs, heldMs }) + '\n');
    }
}

export async function verifyGroupReadReplay(storage: string, agents: readonly string[]): Promise<void> {
    const trigger = Number(await readFile(join(storage, 'group-replay-start'), 'utf8'));
    if (!Number.isSafeInteger(trigger) || trigger <= 0) {
        throw new Error('Invalid group read marker');
    }
    const cohorts = new Set<number>();
    for (const [index, agent] of agents.entries()) {
        const file = 'group-reads-' + agent + '.jsonl';
        const expected = index % agentsPerBrowser === 0 ? replayDelayMs : 0;
        const lines = (await readFile(join(storage, file), 'utf8')).split('\n').filter(Boolean);
        if (lines.length > readLimit) {
            throw new Error('Too many group reads');
        }
        for (const line of lines) {
            const row: ApiJsonValue = JSON.parse(line);
            if (
                !isApiJsonObject(row) || typeof row.atEpochMs !== 'number' || row.atEpochMs < trigger ||
                row.requestedMs !== expected || typeof row.heldMs !== 'number' ||
                (expected === 0 ? row.heldMs !== 0 : row.heldMs < expected - 2)
            ) {
                throw new Error('Invalid group read timing');
            }
            cohorts.add(expected);
        }
    }
    if (cohorts.size !== 2) {
        throw new Error('Missing delayed reads or zero-delay controls');
    }
}
