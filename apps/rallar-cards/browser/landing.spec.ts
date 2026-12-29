import { test } from '@playwright/test';

import { checkPublicEntry } from './public-entry.ts';

test('public entry ignores caller-supplied return targets and cannot redeem a court', async ({ page }) => {
    await checkPublicEntry(page);
});
