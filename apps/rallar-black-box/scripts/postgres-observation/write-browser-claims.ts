import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Page } from 'playwright';

import type { BrowserClaimEvent } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/browser-claim-event.ts';

declare global {
    interface Window {
        readonly __readBrowserClaims?: () => readonly BrowserClaimEvent[];
    }
}

export async function writeBrowserClaims(page: Page, agentId: string, closeEvidenceDirectory: string): Promise<void> {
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
}
