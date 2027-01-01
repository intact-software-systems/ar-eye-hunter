import { expect, test } from '@playwright/test';

import { reconnect } from '../players.ts';
import { startParty } from '../start-party.ts';

test('Four Ludo players join, move, recover and vote', async ({ browser }) => {
    test.setTimeout(100000);
    const pages = await startParty(browser, /Ludo/, 4);
    const [host, guest] = pages;
    await host.locator('.ludo-moves button:enabled').first().click();
    for (const page of pages) {
        await expect(page.getByRole('listitem')).toHaveCount(1);
    }
    await reconnect(guest);
    await expect(guest.getByText('You · Jade')).toBeVisible();
    await expect(guest.getByRole('listitem')).toHaveText(await host.getByRole('listitem').allTextContents());
    await guest.getByRole('button', { name: 'Resign' }).click();
    await guest.getByRole('button', { name: 'Confirm resignation' }).click();
    for (const page of pages) {
        await page.getByRole('button', { name: 'Rematch' }).click();
    }
    await expect(host.getByText('You · Jade')).toBeVisible();
    await Promise.all(pages.map((page) => page.close()));
});

test('Ludo against three computer seats finishes on mobile', async ({ page }) => {
    test.setTimeout(180000);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/');
    await page.getByRole('button', { name: /Ludo/ }).click();
    await page.getByRole('button', { name: '4 players' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const done = page.getByRole('button', { name: 'Rematch' });
    const move = page.locator('.ludo-moves button:enabled').first();
    for (let round = 0; round < 300; round++) {
        await expect(done.or(move)).toBeVisible();
        if (await done.isVisible()) {
            break;
        }
        await move.press('Enter');
    }
    await done.click();
    await expect(page.getByText('You · Jade')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('Both friends finish a Ludo race with server rolls', async ({ browser }) => {
    test.setTimeout(180000);
    const pages = await startParty(browser, /Ludo/, 2);
    const [host, guest] = pages;
    const done = host.getByRole('button', { name: 'Rematch' });
    let active = 0;
    for (let ply = 1; ply <= 900; ply++) {
        const player = pages[active];
        const die = player.getByRole('img', { name: /^Die / });
        const move = player.locator('.ludo-moves button:enabled').first();
        await expect(move).toBeVisible();
        if (await die.getAttribute('aria-label') !== 'Die 6') {
            active = 1 - active;
        }
        await move.press('Enter');
        await expect(host.getByRole('listitem')).toHaveCount(ply);
        if (await done.isVisible()) {
            break;
        }
    }
    await expect(done).toBeVisible();
    await expect(guest.getByRole('status')).toContainText('brought all four pawns home');
    await host.getByRole('button', { name: 'Game library' }).click();
    await expect(guest.getByText('The table has closed.')).toBeVisible();
    await Promise.all(pages.map((page) => page.close()));
});
