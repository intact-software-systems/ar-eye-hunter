import type { Page } from 'playwright';

import type { HeadlessWorkerConfig } from '../../src/headless-worker/headless-worker-config.ts';
import { observeBrowserSockets } from './observe-browser-sockets.ts';
import { readLivenessCapture } from './read-liveness-capture.ts';
import { readLocalFleetStorage } from './read-local-fleet-storage.ts';

export async function installBrowserObservation(page: Page, config: HeadlessWorkerConfig): Promise<void> {
    if (readLivenessCapture(process.env)) {
        readLocalFleetStorage(config);
        await page.addInitScript(observeBrowserSockets, new URL(config.apiBaseUrl).host);
    }
}
