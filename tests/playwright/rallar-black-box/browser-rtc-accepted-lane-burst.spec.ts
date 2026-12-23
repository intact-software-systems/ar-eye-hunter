import { expect, test } from '@playwright/test';
import path from 'node:path';

import type { AcceptedLaneBurst } from './browser-rtc-accepted-lane-burst-fixture.ts';

const FIXTURE_URL = `/@fs${
    path.resolve('tests/playwright/rallar-black-box/browser-rtc-accepted-lane-burst-fixture.ts')
}`;

const BURSTS: readonly AcceptedLaneBurst[] = [
    { role: 'accepts', overflow: 'replace-by-key', count: 40, bytes: 1_000 },
    { role: 'accepts', overflow: 'replace-by-key', count: 1, bytes: 40_000 },
    { role: 'accepts', overflow: 'queue', count: 40, bytes: 1_000 },
    { role: 'accepts', overflow: 'drop-old', count: 40, bytes: 1_000 },
    { role: 'accepts', overflow: 'drop-new', count: 40, bytes: 1_000 },
    { role: 'creates', overflow: 'replace-by-key', count: 40, bytes: 1_000 }
];

for (const burst of BURSTS) {
    test(`a ${burst.overflow} lane of the page that ${burst.role} the channel still sends after ${burst.count} x ${burst.bytes} bytes waited for it (D1162)`, async ({ page }) => {
        await page.goto('/');
        const result = await page.evaluate(async ({ fixtureUrl, burst }) => {
            const fixture: typeof import('./browser-rtc-accepted-lane-burst-fixture.ts') = await import(fixtureUrl);
            return await fixture.runAcceptedLaneBurst(burst);
        }, { fixtureUrl: FIXTURE_URL, burst });

        expect(result.submittedAtOpen).toBeGreaterThan(0);
        expect(result).toMatchObject({
            role: burst.role === 'accepts' ? 'Receiver' : 'Initiator',
            bufferedAfterDrain: 0,
            laterStatus: 'sent',
            peerReceivedLater: true
        });
    });
}
