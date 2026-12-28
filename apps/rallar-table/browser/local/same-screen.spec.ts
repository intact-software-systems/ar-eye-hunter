import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { checkersTitle } from '../players.ts';

test.beforeEach(async ({ page }) => {
    await page.route((url) => url.pathname.startsWith('/api/'), (route) => route.abort());
    await page.routeWebSocket(/.*/, () => {});
    await page.goto('/');
});

test('Chess keeps the turn through promotion cancellation and passes it after a choice', async ({ page }) => {
    await chooseSameScreen(page, /Chess/);
    await page.getByLabel('Player 1').fill('Ari');
    await page.getByLabel('Player 2').fill('Bea');
    await page.getByRole('button', { name: /Start game/ }).click();
    const board = page.getByRole('group', { name: 'Chess board' });
    for (const square of 'a2 a4 h7 h5 a4 a5 h5 h4 a5 a6 h4 h3 a6 b7 h3 g2 b7 a8'.split(' ')) {
        await board.getByRole('button', { name: new RegExp('^' + square + ' ') }).click();
    }
    const promotion = page.getByRole('group', { name: 'Promote pawn' });
    await promotion.getByRole('button', { name: 'Cancel' }).click();
    await expect(promotion).toBeHidden();
    await expect(page.getByRole('status')).toContainText('Ari’s turn');
    await expect(board.getByRole('button', { name: /^b7 White pawn/ })).toBeEnabled();
    await expect(page.getByRole('listitem')).toHaveCount(8);
    await board.getByRole('button', { name: /^a8 Black rook/ }).click();
    await promotion.getByRole('button', { name: 'Promote to knight' }).click();
    await expect(board.getByRole('button', { name: /^a8 White knight/ })).toBeVisible();
    await expect(page.getByRole('status')).toContainText('Bea’s turn');
    await expect(page.getByRole('listitem').last()).toHaveText('bxa8=N');
});

test('Forward cannot reopen a confirmed resignation during the rematch', async ({ page }) => {
    await chooseSameScreen(page, /Four in a Row/);
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByRole('status')).toContainText('Player 2’s turn');

    await page.goForward();
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.getByRole('button', { name: /^Column 1 / }).click();
    await expect(page.getByRole('status')).toContainText('Player 1’s turn');
});

test('Back and Forward restore the four-player Ludo roster and layout', async ({ page }) => {
    await chooseSameScreen(page, /Ludo/);
    await page.getByRole('button', { name: '4 players' }).click();
    const names = ['Ari', 'Bea', 'Cal', 'Dee'];
    for (const [index, name] of names.entries()) {
        await page.getByLabel('Player ' + (index + 1)).fill(name);
    }
    await page.getByRole('button', { name: 'Pass and play' }).click();

    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Choose opponent' })).toBeVisible();
    await page.goForward();
    await expect(page.getByRole('button', { name: '4 players', pressed: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pass and play', pressed: true })).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(4);
    for (const [index, name] of names.entries()) {
        await expect(page.getByLabel('Player ' + (index + 1))).toHaveValue(name);
    }
});

test('Ludo names the resigning player after seats rotate', async ({ page }) => {
    await chooseSameScreen(page, /Ludo/);
    await page.getByRole('button', { name: '3 players' }).click();
    await page.getByLabel('Player 3').fill('Cal');
    await page.getByRole('button', { name: /Start game/ }).click();
    const resign = page.getByRole('button', { name: 'Resign', exact: true });
    const confirm = page.getByRole('button', { name: 'Confirm resignation' });
    await resign.click();
    await confirm.click();
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByRole('status')).toContainText('Cal’s turn');
    await resign.click();
    await confirm.click();
    await expect(page.getByRole('status')).toContainText('Cal resigned. No winner.');
});

test('holding Enter passes only one Ludo turn', async ({ page }) => {
    await chooseSameScreen(page, /Ludo/);
    await page.getByRole('button', { name: '3 players' }).click();
    await page.getByLabel('Player 3').fill('Cal');
    await setDie(page, 2);
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.getByRole('button', { name: 'Pass', exact: true }).focus();
    await page.keyboard.down('Enter');
    await expect(page.getByRole('status')).toContainText('Player 2’s turn');
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await expect(page.getByRole('listitem')).toHaveCount(1);
    await page.getByRole('button', { name: 'Pass', exact: true }).press('Enter');
    await expect(page.getByRole('status')).toContainText('Cal’s turn');
});
for (const count of [2, 3, 4]) {
    test('Ludo shares the board offline with ' + count + ' players', async ({ page }) => {
        await chooseSameScreen(page, /Ludo/);
        await expect(page.getByRole('textbox')).toHaveCount(2);
        await page.getByRole('button', { name: '4 players' }).click();
        await page.getByRole('button', { name: count + ' players' }).click();
        await expect(page.getByRole('textbox')).toHaveCount(count);
        const names = ['Ari', 'Bea', 'Cal', 'Dee'].slice(0, count);
        const colours = count === 2 ? ['Ruby', 'Gold'] : ['Ruby', 'Jade', 'Gold', 'Ocean'].slice(0, count);
        for (const [index, name] of names.entries()) {
            await page.getByLabel('Player ' + (index + 1)).fill(name);
        }
        await page.getByRole('button', { name: 'Pass and play' }).click();
        await setDie(page, 6);
        await page.getByRole('button', { name: /Start game/ }).click();
        for (const [index, name] of names.entries()) {
            await expect(page.getByText(name + ' · ' + colours[index])).toBeVisible();
        }

        const board = page.getByRole('group', { name: 'Ludo board' });
        const ready = page.getByRole('button', { name: /Ready/ });
        await expect(board.getByRole('img', { name: 'Die 6' })).toBeVisible();
        await setDie(page, 2);
        await board.getByRole('button', { name: 'Pawn 1 Yard' }).dblclick();
        await expect(page.getByRole('listitem')).toHaveText(['Ruby 6 · Pawn 1 enters']);
        await expect(page.getByRole('status')).toContainText('Ari’s turn');
        await expect(ready).toHaveCount(0);
        await expect(board.getByRole('img', { name: 'Die 2' })).toBeVisible();
        await board.getByRole('button', { name: 'Pawn 1 Start' }).click();

        for (const name of names.slice(1)) {
            await expect(ready).toContainText(name);
            await ready.click();
            await board.getByRole('button', { name: 'Pass', exact: true }).click();
        }
        await expect(ready).toContainText('Ari');
        await ready.click();
        await page.getByRole('button', { name: 'Resign', exact: true }).click();
        await page.getByRole('button', { name: 'Confirm resignation' }).click();
        await page.getByRole('button', { name: 'Rematch' }).click();
        await expect(page.getByRole('listitem')).toHaveCount(0);
        for (const [index, name] of names.entries()) {
            await expect(page.getByText(name + ' · ' + colours[(index + 1) % count])).toBeVisible();
        }
        await page.getByRole('button', { name: 'Game library' }).click();
        await page.getByRole('button', { name: 'Leave', exact: true }).click();
        await expect(page.getByRole('button', { name: checkersTitle })).toBeVisible();
    });
}

async function chooseSameScreen(page: Page, title: RegExp) {
    await page.getByRole('button', { name: title }).click();
    const share = page.getByRole('button', { name: 'Same Screen', exact: true });
    await expect(share).toBeVisible();
    await expect(page.getByRole('button', { name: 'Friend', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: /Start game/ })).toBeEnabled();
    await share.click();
}

async function setDie(page: Page, face: number) {
    await page.evaluate((face) => {
        const random = Crypto.prototype.getRandomValues.bind(crypto);
        crypto.getRandomValues = (bytes) => {
            if (bytes instanceof Uint8Array && bytes.length === 1) {
                bytes[0] = face - 1;
                return bytes;
            }
            return random(bytes);
        };
    }, face);
}
