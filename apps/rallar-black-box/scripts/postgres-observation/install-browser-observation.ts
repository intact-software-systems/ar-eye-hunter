import type { Page } from 'playwright';

import { retryModeForAgent } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/retry-replay-report.ts';

import type { HeadlessWorkerConfig } from '../../src/headless-worker/headless-worker-config.ts';
import { readRetryReplayMode } from './create-browser-claim-probe.ts';
import { observeBrowserSockets } from './observe-browser-sockets.ts';
import { readLivenessCapture } from './read-liveness-capture.ts';
import { readLocalFleetStorage } from './read-local-fleet-storage.ts';

export async function installBrowserObservation(
    page: Page,
    config: HeadlessWorkerConfig,
    agentId: string
): Promise<void> {
    if (readLivenessCapture(process.env)) {
        readLocalFleetStorage(config);
        await page.addInitScript(observeBrowserSockets, new URL(config.apiBaseUrl).host);
    }
    const retry = readRetryReplayMode(process.env);
    if (retry) {
        readLocalFleetStorage(config);
        await page.addInitScript((mode) => {
            Object.defineProperty(window, '__retryMode', { value: mode });
        }, retryModeForAgent(retry, agentId));
    }
}
