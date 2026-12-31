import { expect, type Page } from '@playwright/test';

import { reconnect } from '../players.ts';

export const diagnosticsName = 'Rallar diagnostics';

export async function observeClipboard(page: Page) {
    await page.evaluate(() => {
        let copied = '';
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
                writeText: async (text: string) => {
                    // The displayed age may change between Playwright actions.
                    const preview = document.querySelector('[aria-label="Diagnostics preview"]');
                    if (preview?.textContent === text) {
                        copied = text;
                    }
                },
                readText: async () => copied
            }
        });
    });
}
export async function openDiagnostics(page: Page) {
    await page.getByRole('button', { name: diagnosticsName }).click();
    const dialog = page.getByRole('dialog', { name: diagnosticsName });
    await expect(dialog).toBeVisible();
    return dialog;
}

export async function checkFriendReport(page: Page) {
    if (process.env.VITE_TABLE_DIAGNOSTICS !== 'true') {
        return;
    }
    await observeClipboard(page);
    const dialog = await openDiagnostics(page);
    await expect(dialog).toContainText('server referee');
    await expect(dialog).toContainText(/Revision \d+/);
    await dialog.getByRole('button', { name: 'Copy diagnostics' }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(/Revision \d+/.test(copied), 'The clipboard contains the displayed connection report').toBe(true);
    const gameData =
        /\b(Red|Blue|goal|notes|rack|preview|orders|deal|inspections|masks|cargo|seals|witness|scores|investors|stock|board)\b|:\/\/|\[|\{/i;
    expect(gameData.test(copied) || /\b[A-Z]{8}\b/.test(copied), 'Only connection metadata is copied').toBe(false);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
}

export async function reconnectWithReport(page: Page) {
    await checkFriendReport(page);
    await reconnect(page);
    await expect(page.getByText('Your turn', { exact: true })).toBeVisible();
    await checkFriendReport(page);
}
