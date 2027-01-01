import { expect, test, type Page } from '@playwright/test';

import { pasteInvitation } from './paste-invitation.ts';

import { beaconCourses } from '../beacon-course.ts';

async function typeWord(page: Page) {
    const field = page.getByRole('textbox', { name: 'Type the word' });
    await expect(field).toBeEnabled({ timeout: 15000 });
    const word = await page.getByTestId('beacon-target').innerText();
    await field.pressSequentially(word);
    await expect(field).toHaveValue('');
    return word;
}

async function joinRace(page: Page, link: string, watch = false) {
    await page.goto('/beacon-dash');
    await pasteInvitation(page.getByLabel('Private invitation'), link);
    await page.getByRole('button', { name: watch ? 'Watch' : 'Join game', exact: true }).click();
}

for (const course of beaconCourses) {
    test(course + ' simultaneous race, interrupted delivery, standings and rematch', async ({ page, browser }) => {
        test.setTimeout(300000);
        await page.goto('/beacon-dash');
        await page.getByLabel('Course').selectOption(course);
        await page.getByRole('button', { name: 'Host Beacon Dash' }).click();
        await page.getByText('Invite players').click({ timeout: 30000 });
        const link = await page.getByLabel('Private link').inputValue();
        const guest = await browser.newPage();
        const viewer = await browser.newPage();
        try {
            await joinRace(guest, link);
            await page.getByText('Invite one watcher').click();
            const screen = await page.getByLabel('Watch link').inputValue();
            await joinRace(viewer, screen, true);
            await expect(viewer.getByText('Watching', { exact: true })).toBeVisible({ timeout: 20000 });
            await expect(viewer.getByRole('button', { name: 'Keyboard ready' })).toHaveCount(0);
            for (const player of [page, guest]) {
                await player.getByRole('button', { name: 'Keyboard ready' }).click();
            }
            await page.getByRole('button', { name: 'Start race' }).click({ timeout: 15000 });
            await expect(page.getByText('Heat 1 / 5')).toBeVisible();
            const keyboard = page.getByRole('textbox', { name: 'Type the word' });
            await keyboard.click();
            await page.route('**/api/games/**/requests/*', async (route) => {
                expect((await route.fetch()).status()).toBe(200);
                await route.abort();
            }, { times: 1 });
            await expect(guest.getByText('Heat 1 / 5')).toBeVisible();
            await expect(page.getByTestId('beacon-target')).toBeVisible({ timeout: 15000 });
            await expect(keyboard).toBeFocused();
            const [first, second] = await Promise.all([typeWord(page), typeWord(guest)]);
            expect(first).toBe(second);
            await typeWord(page);
            await expect(page.getByTestId('beacon-progress')).toContainText('Confirmed · 2', { timeout: 10000 });
            await expect(guest.getByTestId('beacon-progress')).toContainText('Confirmed · 1');
            await guest.reload();
            await expect(guest.getByTestId('beacon-progress')).toContainText('Confirmed · 1', { timeout: 15000 });
            await expect(viewer.getByTestId('beacon-target')).toHaveCount(0);
            await expect(viewer.getByText(/Windows lit · 2/)).toBeVisible();
            await page.getByRole('button', { name: 'Remove watcher' }).click();
            await expect(page.getByText(/Watcher removed/)).toBeVisible({ timeout: 10000 });
            for (let heat = 1; heat <= 4; heat++) {
                await expect(page.getByText('Heat ' + heat + ' / 5')).toBeVisible();
                await page.getByRole('button', { name: 'Next heat' }).click({ timeout: 40000 });
            }
            await expect(page.getByText('Final standings')).toBeVisible({ timeout: 40000 });
            await expect(guest.locator('ol li')).toHaveText(await page.locator('ol li').allTextContents());
            for (const player of [page, guest]) {
                await player.getByRole('button', { name: 'Play again' }).click();
            }
            await page.getByRole('button', { name: 'Start rematch' }).click({ timeout: 12000 });
            await expect(guest.getByTestId('beacon-progress')).toContainText('Confirmed · 0', { timeout: 12000 });
        }
        finally {
            await guest.close();
            await viewer.close();
        }
    });
}
