import { expect, type Page } from '@playwright/test';
import { registerHunter } from '../../../tests/playwright/tournament-journey.ts';

export async function openArena(page: Page) {
    const { username, password } = await registerHunter(page, 'relic', 5);
    await page.goto('http://127.0.0.1:5384');
    await page.getByRole('button', { name: 'Browse tournaments' }).click();
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in to Relic Hunters' }).click();
    await expect(page.getByText(/No published tournaments/)).toBeVisible({ timeout: 30000 });
}
