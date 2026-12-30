import { expect, test } from '@playwright/test';

import { reconnect } from '../players.ts';
import { startParty } from '../start-party.ts';

for (const variant of ['Classic', 'Tactical']) {
    const name = 'Stigespill ' + variant;
    test(name + ' plays offline on a phone and remembers the computer setup', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 700 });
        await page.goto('/');
        await page.getByRole('button', { name }).click();
        await page.getByText('How to play').click();
        await expect(page.getByText(/exactly the same odds/)).toBeVisible();
        await page.getByRole('button', { name: '4 players' }).click();
        await page.getByRole('button', { name: 'Expert' }).click();
        await page.getByRole('button', { name: /Start game/ }).click();
        const board = page.getByRole('group', { name: name + ' board' });
        await board.getByRole('button', { name: 'Zoom in' }).click();
        await board.getByRole('button', { name: 'Fit board' }).click();
        const roll = board.getByRole('button', { name: 'Roll die' });
        await roll.press('Space');
        if (variant === 'Tactical') {
            await board.getByRole('button', { name: /Pawn 2/ }).click();
        }
        const moves = variant === 'Tactical' ? 8 : 4;
        await expect(page.getByRole('listitem')).toHaveCount(moves);
        await expect(roll).toBeEnabled();
        await page.context().setOffline(true);
        await roll.press('Enter');
        if (variant === 'Tactical') {
            await board.getByRole('button', { name: /Pawn 1/ }).click();
        }
        await expect(page.getByRole('listitem')).toHaveCount(moves * 2);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
        await page.context().setOffline(false);
        await page.reload();
        await page.getByRole('region', { name: 'Play again' }).getByRole('link', { name }).click();
        await expect(page.getByRole('button', { name: 'Expert', pressed: true })).toBeVisible();
        await expect(page.getByRole('button', { name: '4 players', pressed: true })).toBeVisible();
    });
}

test('Stigespill Tactical preserves a pending choice across a dropped submission and switches to Classic by vote', async ({ browser }) => {
    test.setTimeout(180000);
    let drop = true;
    const pages = await startParty(browser, /Stigespill Tactical/, {
        watch(page, seat) {
            if (seat === 0) {
                void page.routeWebSocket('**/table-play', (socket) => {
                    const referee = socket.connectToServer();
                    socket.onMessage((message) => {
                        if (drop && typeof message === 'string' && JSON.parse(message)?.action === 1) {
                            drop = false;
                            void socket.close();
                            void referee.close();
                            return;
                        }
                        referee.send(message);
                    });
                });
            }
        }
    });
    const [host, guest] = pages;
    try {
        await host.getByRole('button', { name: 'Roll die' }).click();
        const history = guest.getByRole('listitem');
        await expect(history).toHaveText([/Red rolled [1-6]/]);
        const initial = await history.allTextContents();
        const move = host.getByRole('button', { name: /Pawn 2/ });
        await move.click();
        await expect(host.getByRole('status')).toContainText('Reconnecting');
        await host.getByRole('button', { name: 'Reconnect' }).click();
        await expect(move).toBeEnabled();
        await expect(host.getByRole('listitem')).toHaveText(initial);
        await move.click();
        await expect(history).toHaveText([initial[0], /Red pawn 2/]);
        await reconnect(guest);
        await expect(guest.getByRole('button', { name: 'Roll die' })).toBeEnabled();
        await guest.getByRole('button', { name: 'Resign' }).click();
        await guest.getByRole('button', { name: 'Confirm resignation' }).click();
        await host.getByRole('button', { name: 'Choose another game' }).click();
        await host.getByRole('button', { name: 'Suggest Stigespill Classic' }).click();
        await guest.getByRole('button', { name: 'Play Stigespill Classic' }).click();
        for (const page of pages) {
            await expect(page.getByRole('heading', { name: 'Stigespill Classic' })).toBeVisible();
        }
        const first = await host.getByRole('button', { name: 'Roll die' }).isEnabled() ? host : guest;
        await first.getByRole('button', { name: 'Roll die' }).click();
        for (const page of pages) {
            await expect(page.getByRole('listitem')).toHaveText([/Red rolled [1-6] · 0 →/]);
        }
    }
    finally {
        await Promise.all(pages.map((page) => page.close()));
    }
});

test('Stigespill Tactical hands over only after the pawn choice and rotates names on rematch', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.getByRole('button', { name: 'Stigespill Tactical' }).click();
    await page.getByRole('button', { name: 'Same Screen' }).click();
    await page.getByLabel(/Player 1 · Red/).fill('Ada');
    await page.getByLabel(/Player 2 · Blue/).fill('Bea');
    await page.getByRole('button', { name: 'Pass and play' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.context().setOffline(true);
    await page.getByRole('button', { name: 'Roll die' }).press('Enter');
    await expect(page.getByRole('status')).toContainText('Ada’s turn');
    await page.getByRole('button', { name: /Pawn 2/ }).press('Space');
    await expect(page.getByRole('status')).toContainText('Pass to Bea');
    const board = page.getByRole('group', { name: 'Stigespill Tactical board' });
    await expect(board.getByText('R2', { exact: true })).toBeVisible();
    expect(await board.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
    await page.getByRole('button', { name: /Ready · Bea/ }).click();
    await page.getByRole('button', { name: 'Resign' }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await expect(page.getByRole('status')).toContainText('Ada won');
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByRole('status')).toContainText('Bea’s turn');
    await expect(page.getByText('No moves yet')).toBeVisible();
});
