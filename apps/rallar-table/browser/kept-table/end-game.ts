import { expect, type Page } from '@playwright/test';

/** Ends a game that the room keeps, for both players. */
export async function endGame(page: Page) {
    await page.getByRole('button', { name: 'End game' }).click();
    await page.getByRole('button', { name: 'End for both' }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible({ timeout: 30000 });
}
