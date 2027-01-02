import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';

import { placeMask } from '../games/memory/place-mask.ts';
import { startOrientedGame } from './start-oriented-game.ts';

const portrait = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
test.use({ hasTouch: true, viewport: portrait, trace: 'off', screenshot: 'off', video: 'off' });

async function uncover(page: Page, player: number) {
    await expect(page.getByRole('status')).toHaveText('Pass to Player ' + player);
    await expect(page.getByRole('list', { name: 'Moves' })).toHaveCount(0);
    await expect(
        page.getByRole('group', {
            name: /Your fleet|Target waters|Dominoes board|Festival Faces board|Mist Patrol board/,
            includeHidden: true
        })
    ).toHaveCount(0);
    // Successive Ready taps at the same coordinates can count as a double tap, which keeps the cover closed.
    await page.getByRole('button', { name: 'Ready · Player ' + player }).press('Enter');
    await expect(page.getByRole('status')).toContainText('Player ' + player + '’s turn');
}

async function expectAboveLeft(first: Locator, last: Locator) {
    await expect(first).toBeVisible();
    const start = (await first.boundingBox())!;
    const end = (await last.boundingBox())!;
    expect(start.x).toBeLessThan(end.x);
    expect(start.y).toBeLessThan(end.y);
}

test('Gold deploys pointing up and fires from the turned chart', async ({ page }) => {
    const rotate = await startOrientedGame(page, 'Battleship');
    await page.evaluate(() => {
        Math.random = () => 0;
    });
    const deploy = page.getByRole('button', { name: 'Deploy fleet' });
    await uncover(page, 1);
    await deploy.tap();
    await uncover(page, 2);
    const start = page.getByLabel('F10 Water');
    await expectAboveLeft(page.getByLabel('J10 Water'), page.getByLabel('A1 Carrier'));
    await expect(page.getByText(/pointing left/)).toBeVisible();
    await page.getByRole('button', { name: 'Rotate' }).press('Enter');
    await expect(page.getByText(/pointing up/)).toBeVisible();
    await start.tap();
    await page.setViewportSize(landscape);
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await uncover(page, 2);
    const anchor = page.getByLabel('F10 Carrier');
    const hull = (await anchor.locator('svg').boundingBox())!;
    const tip = (await page.getByLabel('J10 Carrier').boundingBox())!;
    expect(Math.abs(hull.y - tip.y)).toBeLessThan(2);
    expect(Math.abs(hull.height - 5 * tip.height)).toBeLessThan(2);
    await deploy.tap();
    await uncover(page, 1);
    await page.getByLabel('Fire J10').tap();
    await uncover(page, 2);
    await page.getByRole('button', { name: 'Your fleet' }).tap();
    await expectAboveLeft(page.getByLabel('J10 Carrier Hit'), page.getByLabel('A1 Water'));
    await page.getByRole('button', { name: 'Target waters' }).tap();
    await rotate.uncheck();
    await expectAboveLeft(page.getByLabel('Fire A1', { exact: true }), page.getByLabel('Fire J10'));
    await rotate.check();
    await expectAboveLeft(page.getByLabel('Fire J10'), page.getByLabel('Fire A1', { exact: true }));
    await page.getByLabel('Fire A1', { exact: true }).press('Space');
    await uncover(page, 1);
    await expect(page.getByRole('listitem')).toHaveText([
        'Navy deployed',
        'Gold deployed',
        'Navy J10 · Hit',
        'Gold A1 · Hit'
    ]);
});

test('Ivory extends the visible left end with the canonical right move', async ({ page }) => {
    await page.addInitScript(() => {
        const random = crypto.getRandomValues.bind(crypto);
        crypto.getRandomValues = (values) => values instanceof Uint32Array ? values.fill(0) : random(values);
    });
    const rotate = await startOrientedGame(page, 'Dominoes');
    await uncover(page, 1);
    await page.getByLabel('Tile 0–1').tap();
    await uncover(page, 2);
    const tiles = page.getByRole('group', { name: 'Chain' }).getByRole('img');
    await expect(tiles.first()).toHaveAccessibleName('1–0');
    await page.getByLabel('Tile 1–2').press('Enter');
    await uncover(page, 1);
    await page.getByLabel('Tile 0–3').tap();
    await uncover(page, 2);
    await expect(tiles.first()).toHaveAccessibleName('2–1');
    await expect(tiles.last()).toHaveAccessibleName('0–3');
    await expect(page.getByText('Left · 2')).toBeVisible();
    await expect(page.getByText('Right · 3')).toBeVisible();
    await page.getByLabel('Tile 2–3').tap();
    await expect(rotate).toBeDisabled();
    await page.setViewportSize(landscape);
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await uncover(page, 2);
    await page.getByRole('button', { name: 'Play left' }).press('Enter');
    await uncover(page, 1);
    await expect(tiles.last()).toHaveAccessibleName('2–3');
    await expect(page.getByRole('status')).toContainText('Ivory · 2–3 right');
});

test('Blue sees hidden rivals above the patrol and scouts the named beacon', async ({ page }) => {
    await startOrientedGame(page, 'Mist Patrol');
    const deploy = page.getByRole('button', { name: 'Deploy patrol' });
    await uncover(page, 1);
    await deploy.tap();
    await uncover(page, 2);
    await expectAboveLeft(page.getByLabel('C1 Red hidden'), page.getByLabel('A5 Blue Lark'));
    await page.getByRole('button', { name: 'Change formation' }).press('Space');
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await uncover(page, 2);
    await expect(page.getByLabel('B5 Blue Tide')).toBeVisible();
    await deploy.tap();
    await uncover(page, 1);
    await page.getByLabel('A1 Red Lark').tap();
    await page.getByLabel('A2 empty Step').tap();
    await uncover(page, 2);
    await page.getByLabel('A5 Blue Lark').press('Enter');
    await page.setViewportSize(landscape);
    await page.getByLabel('A4 empty Step').press('Space');
    await uncover(page, 1);
    await page.getByLabel('A2 Red Lark').tap();
    await page.getByLabel('A3 beacon empty Step').tap();
    await uncover(page, 2);
    await page.getByLabel('A4 Blue Lark').tap();
    await page.getByRole('button', { name: 'Scout', exact: true }).tap();
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await uncover(page, 2);
    await page.getByLabel('A3 beacon Red hidden Scout').press('Enter');
    await uncover(page, 1);
    await expect(page.getByRole('status')).toContainText('Blue scouted A3 · Lark');
    await expect(page.getByLabel('A3 beacon Red Lark revealed')).toBeVisible();
});

test('Blue remembers a turned mask and both players compare canonical squares', async ({ page }) => {
    await startOrientedGame(page, 'Festival Faces');
    await uncover(page, 1);
    const hide = page.getByRole('button', { name: 'Hide mask' });
    await hide.tap();
    await placeMask(page);
    await uncover(page, 2);
    const preview = page.getByRole('group', { name: 'Mask preview' });
    await expectAboveLeft(preview.getByText('E5'), preview.getByText('A1'));
    await hide.press('Space');
    await expect(preview).toHaveCount(0);
    const mask = page.getByRole('group', { name: 'Your mask' });
    await expectAboveLeft(mask.getByLabel('E5'), mask.getByLabel('A1'));
    await mask.getByLabel('E5').tap();
    await page.setViewportSize(landscape);
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await uncover(page, 2);
    await expect(preview).toHaveCount(0);
    await expect(mask.getByLabel('E5 · Eye')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Wink', pressed: true })).toBeVisible();
    for (const cell of ['D4', 'C3', 'B2', 'A1']) {
        await mask.getByLabel(cell).press('Enter');
    }
    await page.getByRole('button', { name: 'Submit mask' }).tap();
    await uncover(page, 1);
    await expect(page.getByRole('status')).toContainText('Blue submitted a mask');
    await page.getByText('Round 1 comparison').tap();
    await expect(page.getByRole('row', { name: /Eye/ }).getByRole('cell')).toHaveText([/[A-E][1-5]/, 'A1', 'E5']);
});
