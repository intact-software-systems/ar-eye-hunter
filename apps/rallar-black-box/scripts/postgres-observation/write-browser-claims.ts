import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { BrowserClaimEvent } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/browser-claim-event.ts';
import {
    retryModeForAgent,
    type RetryReplayReport
} from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/retry-replay-report.ts';

import { readRetryReplayMode } from './create-browser-claim-probe.ts';
import { readLivenessCapture } from './read-liveness-capture.ts';
import type { RetryReplay } from './retry-replay.ts';

declare global {
    interface Window {
        readonly __retryMode?: RetryReplayReport['mode'];
        readonly __readRetryReplay?: () => ReturnType<RetryReplay['snapshot']>;
        readonly __readBrowserClaims?: () => readonly BrowserClaimEvent[];
    }
}

interface AgentPage {
    url(): string;
    evaluate<T>(read: () => T): Promise<T>;
}

export async function writeBrowserClaims(
    page: AgentPage,
    agentId: string,
    closeEvidenceDirectory: string
): Promise<void> {
    if (!/^controller-\d+$/.test(agentId) || new URL(page.url()).hostname !== '127.0.0.1') {
        throw new Error('Expected a local fleet controller');
    }
    const claims = await page.evaluate(() => window.__readBrowserClaims?.());
    if (!claims) {
        throw new Error('Browser claim probe unavailable');
    }
    const file = join(dirname(closeEvidenceDirectory), 'browser-claims-' + agentId + '.jsonl');
    const journal = claims.map((claim) => {
        const { effectId, stage, atEpochMs, expiresAtMs } = claim;
        if ('selector' in claim) {
            const { pages, newPages, visits } = claim.selector;
            return JSON.stringify({ effectId, stage, atEpochMs, expiresAtMs, selector: { pages, newPages, visits } }) +
                '\n';
        }
        return JSON.stringify({ effectId, stage, atEpochMs, expiresAtMs }) + '\n';
    }).join('');
    await writeFile(file, journal, { flag: 'wx', mode: 0o600 });
    if (readLivenessCapture(process.env)) {
        const sockets = await page.evaluate(() => window.__readBrowserSockets?.());
        // Preserve independent retry evidence. The fleet report gates missing socket observations.
        await writeFile(join(dirname(file), 'browser-ws-' + agentId + '.json'), JSON.stringify(sockets ?? []), {
            flag: 'wx',
            mode: 0o600
        });
    }
    const mode = readRetryReplayMode(process.env);
    if (mode) {
        const replay = await page.evaluate(() => window.__readRetryReplay?.());
        if (replay === undefined || (replay !== null && replay.mode !== retryModeForAgent(mode, agentId))) {
            throw new Error('Missing or mismatched retry observation');
        }
        await writeFile(join(dirname(file), 'retry-' + agentId + '.json'), JSON.stringify(replay), {
            flag: 'wx',
            mode: 0o600
        });
    }
}
