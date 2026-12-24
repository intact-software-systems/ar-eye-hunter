import { expect, test } from '@playwright/test';

import {
    createGroupSnapshot,
    enterRelicExpedition,
    startRelicBrowserBackend
} from './relic-browser-backend.ts';
import { createFinishedRelicSnapshot, createRelicSnapshotWithPlayers } from './relic-browser-snapshots.ts';

test('dismisses a refused plan when another hunter advances the expedition to the finale', async ({ page }) => {
    const refusal = 'Review the revealed actions before planning the next turn.';
    const backend = await startRelicBrowserBackend(page, {
        rooms: [createGroupSnapshot({ onlineMemberCount: 2 })],
        relicSnapshot: createRelicSnapshotWithPlayers(2, 'planning'),
        commandRefusal: refusal
    });
    await enterRelicExpedition(page);
    await expect(page.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
    await page.getByRole('button', { name: 'Submit Plan' }).click();
    await expect(page.getByText(refusal, { exact: true })).toBeVisible();
    backend.publishSnapshot(createFinishedRelicSnapshot());
    await expect(page.getByLabel('Current turn summary').getByText('Expedition complete', { exact: true }))
        .toBeVisible();
    await expect(page.getByText(refusal, { exact: true })).toHaveCount(0);
});
