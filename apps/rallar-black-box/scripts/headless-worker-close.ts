import { existsSync, watch } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';

export interface CloseEvidence {
    readonly agentId: string;
    readonly status: 'acknowledged' | 'unavailable' | 'failed' | 'timeout';
    readonly elapsedMs: number;
}

function agentPath(directory: string, agentId: string) {
    if (!/^[a-zA-Z0-9_-]{1,96}$/.test(agentId)) {
        throw new Error('Invalid close evidence agent');
    }
    return join(directory, agentId);
}

export function closeMarkerPath(directory: string, agentId: string): string {
    return agentPath(directory, agentId) + '.closed';
}

// Only the local experiment supplies this private, empty launch directory. Its journal
// reader publishes a marker after both teardown events have reached the controller.
export async function waitForCloseMarker(directory: string, agentId: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const marker = closeMarkerPath(directory, agentId);
    const observed = Promise.withResolvers<void>();
    function check() {
        if (existsSync(marker)) {
            observed.resolve();
        }
    }
    const watcher = watch(directory, { signal }, check);
    watcher.once('error', observed.reject);
    watcher.once('close', () => observed.reject(new Error('Close observation ended')));
    try {
        check();
        await observed.promise;
    }
    finally {
        watcher.close();
    }
}

export async function writeCloseEvidence(directory: string, evidence: CloseEvidence): Promise<void> {
    const path = agentPath(directory, evidence.agentId) + '.json';
    await writeFile(path, JSON.stringify(evidence), { flag: 'wx', mode: 0o600 });
}

export async function readCloseEvidence(directory: string, agentId: string): Promise<CloseEvidence> {
    const path = agentPath(directory, agentId) + '.json';
    const evidence: ApiJsonValue = JSON.parse(await readFile(path, 'utf8'));
    if (!isApiJsonObject(evidence) || evidence.agentId !== agentId) {
        throw new Error('Mismatched worker close evidence');
    }
    const { status, elapsedMs } = evidence;
    if (
        (status !== 'acknowledged' && status !== 'failed' && status !== 'timeout' && status !== 'unavailable') ||
        typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs < 0
    ) {
        throw new Error('Invalid worker close evidence');
    }
    return { agentId, status, elapsedMs };
}
