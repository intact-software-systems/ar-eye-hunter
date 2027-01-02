import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';

import { startOrientedGame } from './start-oriented-game.ts';

test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

async function expectAbove(top: Locator, bottom: Locator) {
    await expect(top).toBeVisible();
    await expect(bottom).toBeVisible();
    expect((await top.boundingBox())!.y).toBeLessThan((await bottom.boundingBox())!.y);
}

async function playLudoTurn(page: Page, colour: 'Ruby' | 'Gold') {
    const board = page.getByRole('group', { name: 'Ludo board' });
    const ready = page.getByRole('button', { name: /Ready/ });
    const history = page.getByRole('listitem').last();
    const move = board.getByRole('button', { name: 'Move ' + colour + ' 1', exact: true });
    await expect(board).toContainText(colour + ' rolled 6');
    await move.tap();
    await expect(history).toHaveText(colour + ' 6 · Pawn 1 enters');

    await expect(board).toContainText(colour + ' rolled 1');
    await expect(ready).toHaveCount(0);
    const ruby = board.getByLabel(/Ruby 4$/);
    const gold = board.getByLabel(/Gold 4$/);
    await expectAbove(colour === 'Ruby' ? ruby : gold, colour === 'Ruby' ? gold : ruby);
    await move.tap();
    await expect(history).toHaveText(colour + ' 1 · Pawn 1 → 1');
    await expect(ready).toBeVisible();
}

for (const rendering of ['flat', 'canvas'] as const) {
    test('Ludo keeps a bonus roll facing the same player (' + rendering + ')', async ({ page }) => {
        await page.addInitScript(() => {
            const faces = [6, 1, 6, 1, 1];
            const random = crypto.getRandomValues.bind(crypto);
            crypto.getRandomValues = (bytes) => {
                if (bytes instanceof Uint8Array && bytes.length === 1 && faces.length) {
                    bytes[0] = faces.shift()! - 1;
                    return bytes;
                }
                return random(bytes);
            };
        });
        const face = await startOrientedGame(page, 'Ludo', rendering);
        const ruby = page.getByLabel(/Ruby 4$/);
        const gold = page.getByLabel(/Gold 4$/);
        const ready = page.getByRole('button', { name: /Ready/ });
        await playLudoTurn(page, 'Ruby');
        await expectAbove(ruby, gold);
        await ready.tap();
        await page.setViewportSize({ width: 844, height: 390 });
        await expectAbove(gold, ruby);
        await face.uncheck();
        await expectAbove(ruby, gold);
        await face.check();
        await playLudoTurn(page, 'Gold');
        await expectAbove(gold, ruby);
        await ready.tap();
        await expectAbove(ruby, gold);
    });

    test(
        'Chinese Checkers keeps camp coordinates through a hop and cancellation (' + rendering + ')',
        async ({ page }) => {
            const face = await startOrientedGame(page, 'Chinese Checkers', rendering);
            const ocean = page.getByLabel('Ocean A1');
            const coral = page.getByLabel('Coral Q1');
            const ready = page.getByRole('button', { name: /Ready/ });
            await page.getByLabel('Select N1').tap();
            await page.getByLabel('Move to M5').tap();
            await expectAbove(ocean, coral);
            await expect(page.getByLabel('Ocean D4')).toBeDisabled();
            await ready.tap();
            await expectAbove(coral, ocean);
            await page.getByLabel('Select D4').tap();
            await expect(face).toBeDisabled();
            await page.getByRole('button', { name: 'Cancel', exact: true }).tap();
            await expect(face).toBeEnabled();
            await page.getByRole('button', { name: 'D4', exact: true }).tap();
            await page.setViewportSize({ width: 844, height: 390 });
            await page.getByLabel('Move to E9').press('Enter');
            await expect(page.getByRole('listitem').last()).toHaveText('Ocean · D4 → E9');
            await expectAbove(coral, page.getByLabel('Ocean E9'));
            await ready.tap();
            await expectAbove(ocean, coral);
            await page.getByLabel('Select P1').tap();
            await page.getByLabel('Move to L4').tap();
            await expect(page.getByRole('listitem').last()).toHaveText('Coral · P1 → L4');
        }
    );
}

for (const title of ['Stigespill Classic', 'Stigespill Tactical', 'Sugoroku']) {
    test(title + ' keeps numbered stops upright and places the pawn at the announced destination', async ({ page }) => {
        await startOrientedGame(page, title);
        const journey = title === 'Sugoroku';
        const tactical = title === 'Stigespill Tactical';
        const board = page.getByRole('group', { name: title + ' board' });
        const chart = board.getByRole('img');
        const start = chart.getByText(journey ? '0' : '1', { exact: true });
        const finish = chart.getByText(journey ? '24' : '100', { exact: true });
        const roll = board.getByRole('button', { name: 'Roll die' });
        const ready = page.getByRole('button', { name: /Ready/ });
        await roll.tap();
        if (tactical || journey) {
            await board.getByRole('button', { name: journey ? /^River/ : /^Pawn 1/ }).tap();
        }
        await expect(roll).toBeDisabled();
        await expectAbove(finish, start);
        await ready.tap();
        await expectAbove(start, finish);
        await roll.press('Enter');
        await page.setViewportSize({ width: 844, height: 390 });
        const history = page.getByRole('listitem').last();
        const die = Number((await history.innerText()).match(/Blue rolled (\d)/)?.[1]);
        const destination = !journey && die === 3 ? 23 : die;
        if (journey || tactical) {
            await board.getByRole('button', { name: (journey ? 'River → ' : 'Pawn 2 → ') + destination, exact: true })
                .press('Space');
            await expect(history).toContainText(journey ? 'Blue took River → ' + die : 'Blue pawn 2 · 0 → ' + die);
        }
        await expect(ready).toBeVisible();
        await expectAbove(start, finish);
        const target = chart.getByText(String(destination), { exact: true });
        const pawn = chart.getByText(tactical ? 'B2' : 'B', { exact: true });
        await expectAbove(target, pawn);
        const label = await target.evaluate((element) => {
            if (!(element instanceof SVGTextElement)) {
                throw new Error('Expected a numbered stop');
            }
            return element.getScreenCTM()?.a;
        });
        expect(label).toBeGreaterThan(0);
        const square = (await chart.boundingBox())!.width / (journey ? 5 : 10);
        const piece = (await pawn.boundingBox())!;
        const number = (await target.boundingBox())!;
        expect(Math.abs(piece.x - number.x)).toBeLessThan(square);
        expect(piece.y - number.y).toBeLessThan(square);
        await ready.tap();
        await expectAbove(finish, start);
    });
}
