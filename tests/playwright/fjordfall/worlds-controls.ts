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

export function suggestedWorldFilename(name: string, browserName: string) {
    // Linux WebKit replaces spaces in the download name, leaving the world name intact.
    const stem = browserName === 'webkit' && process.platform === 'linux' ? name.replaceAll(' ', '_') : name;
    return stem + '.fjordfall.json';
}
