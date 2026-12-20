import { expect, type Page } from '@playwright/test';

import { button } from './studio-controls.ts';

export async function openPreviousDocument(page: Page) {
    await page.goto('/?prior');
    // WebKit can still be installing offline play at load. Leave a ready page in history.
    await expect(button(page, 'Start drawing')).toBeVisible();
}
