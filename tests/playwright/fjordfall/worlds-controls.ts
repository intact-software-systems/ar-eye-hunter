import type { Page } from '@playwright/test';

import { button } from './studio-controls.ts';

export async function openEditorSettings(page: Page) {
    await button(page, 'Worlds').click();
    await button(page, 'Settings').click();
}

export async function chooseWorldFile(page: Page) {
    const chooser = page.waitForEvent('filechooser');
    await button(page, 'Import').click();
    return chooser;
}
