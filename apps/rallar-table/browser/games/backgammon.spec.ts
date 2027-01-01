import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { reconnect, startTable } from '../players.ts';

// Keep the first-available keyboard path finite. Only rollDie requests a single byte.
async function useRaceDice(page: Page) {
    await page.addInitScript(() => {
        const faces = [6, 1, 5, 5, 6, 6];
        let index = 0;
        const randomValues = crypto.getRandomValues.bind(crypto);
        crypto.getRandomValues = (bytes) => {
            if (bytes instanceof Uint8Array && bytes.length === 1) {
                bytes[0] = faces[index++ % faces.length] - 1;
                return bytes;
            }
            return randomValues(bytes);
        };
    });
}

function dice(page: Page) {
    return page.getByRole('img', { name: /^Dice / });
}

async function playRoll(page: Page) {
    const available = page.getByRole('button', { name: / available$/ }).first();
    const history = page.getByRole('listitem');
    const revision = await history.count();
    await expect(available).toBeVisible();
    while (await available.isVisible() && await history.count() === revision) {
        await available.press('Enter');
    }
    await expect.poll(() => history.count()).toBeGreaterThan(revision);
}

test('Backgammon can finish against the computer with keyboard and no WebGL', async ({ page }) => {
    test.setTimeout(150000);
    await useRaceDice(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/backgammon-scene.ts*', (route) => route.abort());
    await page.goto('/');
    await page.getByRole('button', { name: /Backgammon/ }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await expect(page.locator('.gammon-board i:visible').first()).toBeVisible();
    const rematch = page.getByRole('button', { name: 'Rematch' });
    const turn = page.getByText('Your turn', { exact: true });
    for (let roll = 0; roll < 250; roll++) {
        await expect(turn.or(rematch)).toBeVisible();
        if (await rematch.isVisible()) {
            break;
        }
        await playRoll(page);
    }
    await rematch.click();
    await expect(page.getByText('You · Onyx')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('Backgammon friends keep the same roll through reconnect and finish a race', async ({ browser }) => {
    test.setTimeout(240000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await useRaceDice(host);
    await startTable(host, guest, /Backgammon/);
    const rematch = host.getByRole('button', { name: 'Rematch' });
    const pages = [host, guest];
    let player = await host.getByText('Your turn', { exact: true }).isVisible() ? 0 : 1;
    for (let roll = 0; roll < 500; roll++) {
        const current = pages[player];
        await expect(current.getByText('Your turn', { exact: true })).toBeVisible();
        await playRoll(current);
        for (const page of pages) {
            await expect(page.getByRole('listitem')).toHaveCount(roll + 1);
        }
        if (await rematch.isVisible()) {
            break;
        }
        if (roll === 0) {
            const accepted = await dice(host).getAttribute('aria-label');
            await reconnect(guest);
            await expect(dice(guest)).toHaveAccessibleName(accepted!);
            await expect(guest.getByRole('listitem')).toHaveText(await host.getByRole('listitem').allTextContents());
        }
        player = 1 - player;
    }
    for (const page of pages) {
        await page.getByText('Rematch', { exact: true }).click();
    }
    await expect(guest.getByText('You · Ivory')).toBeVisible();
    for (const page of pages) {
        await page.close();
    }
});
