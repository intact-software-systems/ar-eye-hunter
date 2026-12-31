import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import {
    retryModeForAgent,
    type RetryReplayReport
} from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/retry-replay-report.ts';

import { readRetryReplayMode } from './create-retry-replay-probe.ts';
import { readLivenessCapture } from './read-liveness-capture.ts';
import type { RetryReplay } from './retry-replay.ts';

declare global {
    interface Window {
        readonly __retryMode?: RetryReplayReport['mode'];
        readonly __readRetryReplay?: () => ReturnType<RetryReplay['snapshot']>;
    }
}

interface AgentPage {
    url(): string;
    evaluate<T>(read: () => T): Promise<T>;
}

/** Writes what the page observed of its sockets and of its retry replay, each where this run asked for it. */
export async function writeBrowserObservation(
    page: AgentPage,
    agentId: string,
    closeEvidenceDirectory: string
): Promise<void> {
    if (!/^controller-\d+$/.test(agentId) || new URL(page.url()).hostname !== '127.0.0.1') {
        throw new Error('Expected a local fleet controller');
    }
    const storage = dirname(closeEvidenceDirectory);
    if (readLivenessCapture(process.env)) {
        const sockets = await page.evaluate(() => window.__readBrowserSockets?.());
        // Preserve independent retry evidence. The fleet report gates missing socket observations.
        await writeEvidence(join(storage, 'browser-ws-' + agentId + '.json'), sockets ?? []);
    }
    const mode = readRetryReplayMode(process.env);
    if (mode) {
        const replay = await page.evaluate(() => window.__readRetryReplay?.());
        if (replay === undefined || (replay !== null && replay.mode !== retryModeForAgent(mode, agentId))) {
            throw new Error('Missing or mismatched retry observation');
        }
        await writeEvidence(join(storage, 'retry-' + agentId + '.json'), replay);
    }
}

async function writeEvidence(file: string, evidence: object | null): Promise<void> {
    await writeFile(file, JSON.stringify(evidence), { flag: 'wx', mode: 0o600 });
}
