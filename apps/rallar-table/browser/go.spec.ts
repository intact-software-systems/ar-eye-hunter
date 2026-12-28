import { expect, test, type Page } from '@playwright/test';

import { reconnect } from './players.ts';
import { startParty } from './start-party.ts';

const title = /9×9 Go/;

test('Score against a worker from a phone keyboard and rotate colours', async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/');
    await page.getByRole('button', { name: title }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const board = page.getByRole('group', { name: 'Go board' });
    await board.getByLabel('E5, empty').press('ArrowRight');
    await expect(board.getByLabel('F5, empty')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(board.getByLabel('F5, Black')).toBeVisible();
    await expect(board.locator('canvas')).toBeVisible();
    const pass = board.getByRole('button', { name: 'Pass', disabled: false });
    const agree = board.getByRole('button', { name: 'Agree score', disabled: false });
    for (let turn = 0; turn < 90; turn++) {
        await expect(pass.or(agree)).toBeVisible();
        if (await agree.isVisible()) {
            break;
        }
        await pass.press('Enter');
    }
    await agree.click();
    await expect(page.getByRole('status')).toContainText(/White by/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByText('You · White')).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(1);
});

async function move(page: Page, name: string) {
    await page.getByRole('button', { name, exact: true }).click();
}

test('Friends join by QR, dispute a capture, reconnect during scoring, agree and rematch', async ({ browser }) => {
    test.setTimeout(90000);
    const pages = await startParty(browser, title, 2);
    const [black, white] = pages;
    await move(black, 'C9, empty');
    await move(white, 'B9, empty');
    await move(black, 'B8, empty');
    await move(white, 'A8, empty');
    await move(black, 'A9, empty');
    await expect(white.getByLabel('B9, empty')).toBeDisabled();
    await move(white, 'Pass');
    await move(black, 'Pass');
    await move(white, 'A9, Black');
    await expect(black.getByLabel(/A9, Black, marked dead/)).toBeVisible();
    await reconnect(black);
    await expect(black.getByLabel(/A9, Black, marked dead/)).toBeEnabled();
    await move(black, 'Resume play');
    await move(black, 'F5, empty');
    await move(white, 'J1, empty');
    await move(black, 'Pass');
    await move(white, 'Pass');
    await move(black, 'Agree score');
    await move(white, 'Agree score');
    for (const page of pages) {
        await expect(page.getByRole('status')).toContainText('Black 5 · White 9.5 · White by 4.5');
        await move(page, 'Rematch');
    }
    await expect(white.getByText('You · Black')).toBeVisible();
    await move(white, 'Resign');
    await move(white, 'Confirm resignation');
    await expect(black.getByRole('status')).toContainText('You won');
    await Promise.all(pages.map((page) => page.close()));
});
