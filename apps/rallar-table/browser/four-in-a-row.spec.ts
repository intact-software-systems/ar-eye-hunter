import { expect, test } from '@playwright/test';

import { play, reconnect, startTable } from './players.ts';

test('seven columns support the keyboard and keep gravity after a rematch', async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await page.goto('/');
    await page.getByRole('button', { name: /Four in a Row/ }).tap();
    await page.getByRole('button', { name: /Start game/ }).tap();
    const column = page.getByRole('button', { name: /^Column 4 / });
    await column.press('Enter');
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expect(page.locator('canvas')).toBeVisible();
    const gl = await page.locator('canvas').evaluateHandle((canvas) =>
        (canvas as HTMLCanvasElement).getContext('webgl2')!
    );
    await page.getByRole('button', { name: 'Resign', exact: true }).tap();
    await page.getByText('Confirm resignation').tap();
    await page.getByText('Rematch').tap();
    await expect.poll(() => gl.evaluate((context) => context.isContextLost())).toBe(true);
    await gl.dispose();
    await expect(page.getByRole('button', { name: /^Column \d Red available/ })).toHaveCount(1);
    await column.tap();
    await expect(page.getByRole('listitem')).toHaveCount(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.close();
});

test('the guest cannot play a new turn until room reentry completes', async ({ browser }) => {
    test.setTimeout(60000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest, /Four in a Row/);
    await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible();

    const entering = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    await guest.route('**/groups/*/sessions/*/requests/*', async (route) => {
        entering.resolve();
        await resume.promise;
        await route.continue();
    }, { times: 1 });
    try {
        await reconnect(guest);
        await entering.promise;
        await play(host, ['Column 1']);
        await expect(guest.getByRole('listitem')).toHaveText(['1']);
        expect(await guest.getByRole('button', { name: /^Column 2 / }).isDisabled()).toBe(true);
    }
    finally {
        resume.resolve();
    }
    await play(guest, ['Column 2']);
    await expect(host.getByRole('listitem')).toHaveText(['1', '2']);
    await guest.close();
    await host.close();
});

test('friends double tap, fill a column, reconnect, win vertically and swap colours', async ({ browser }) => {
    test.setTimeout(90000);
    const host = await browser.newPage({ hasTouch: true });
    const guest = await browser.newPage();
    await startTable(host, guest, /Four in a Row/);
    const moves = '4444441212121'.split('');
    const first = host.getByRole('button', { name: /^Column 4 / });
    const box = await first.boundingBox();
    if (!box) {
        throw new Error('Column is hidden');
    }
    for (let i = 0; i < 2; i++) {
        await host.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    }
    await expect(guest.getByRole('listitem')).toHaveText(['4']);
    for (const [index, column] of moves.entries()) {
        if (index === 0) {
            continue;
        }
        await play(index % 2 ? guest : host, ['Column ' + column]);
        if (index === 5) {
            await expect(host.getByRole('button', { name: /^Column 4 .* full/ })).toBeDisabled();
            await reconnect(guest);
            await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible();
            await expect(guest.getByRole('button', { name: 'Column 4 Red, Gold, Red, Gold, Red, Gold full' }))
                .toBeVisible();
        }
    }
    await expect(host.getByText('You won')).toBeVisible();
    await expect(guest.getByText('You lost')).toBeVisible();
    for (const page of [host, guest]) {
        await expect(page.getByRole('listitem')).toHaveText(moves);
        await expect(page.locator('.winning')).toHaveCount(4);
        await page.getByText('Rematch', { exact: true }).click();
    }
    await play(guest, ['Column 7']);
    await expect(host.getByRole('listitem')).toHaveText(['7']);
    await guest.close();
    await host.close();
});
