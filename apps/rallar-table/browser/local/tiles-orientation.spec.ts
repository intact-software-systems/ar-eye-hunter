import {
    expect,
    test,
    type Locator
} from '@playwright/test';

import { startOrientedGame } from './start-oriented-game.ts';

const portrait = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
test.use({ hasTouch: true, viewport: portrait });

test('Black Hole turns the triangle after Ready and keeps numbered moves upright', async ({ page }) => {
    const rotate = await startOrientedGame(page, 'Black Hole');
    const board = page.getByRole('group', { name: 'Black Hole board' });
    const ready = page.getByRole('button', { name: /Ready/ });
    const apex = board.getByLabel(/^A1 /);
    const corner = board.getByLabel(/^F6 /);
    const opening = board.getByLabel(/^B1 /);
    await opening.tap();
    await expect(corner).toBeDisabled();
    await expectAboveLeft(apex, corner);
    await ready.tap();
    await page.setViewportSize(landscape);
    await expectAboveLeft(corner, apex);
    await expectAboveLeft(corner, opening);
    await expect(opening).toHaveAccessibleName('B1 Red 1 last move');
    await expect(opening).toHaveText('1');
    await expect(corner).toHaveText('F6');
    await rotate.uncheck();
    await expectAboveLeft(apex, corner);
    await rotate.check();
    await corner.press('Space');
    await expect(corner).toHaveAccessibleName('F6 Blue 1 last move');
    await expectAboveLeft(corner, apex);
    await expect(page.getByRole('listitem')).toHaveText(['Red 1 · B1', 'Blue 1 · F6']);
    await page.setViewportSize(portrait);
    await expect(ready).toBeInViewport({ ratio: 1 });
    await ready.tap();
    await expectAboveLeft(apex, corner);
});

test('Harbor Tiles aligns Blue’s flipped Hook, preview and scored ports across a resize', async ({ page }) => {
    const rotate = await startOrientedGame(page, 'Harbor Tiles');
    const board = page.getByRole('group', { name: 'Harbor Tiles board' });
    const ready = page.getByRole('button', { name: /Ready/ });
    const red = board.getByLabel('A1 Red dock');
    const blue = board.getByLabel('G7 Blue dock');
    const start = board.getByLabel(/^G6 /);
    const end = board.getByLabel(/^F4 /);
    await board.getByLabel(/^B1 available/).tap();
    await board.getByRole('button', { name: 'Place Pier +6' }).tap();
    await expect(start).toBeDisabled();
    await expectAboveLeft(red, blue);
    await ready.tap();
    await expectAboveLeft(blue, red);
    const hook = board.getByRole('button', { name: 'Hook', exact: true });
    await hook.tap();
    await board.getByRole('button', { name: 'Flip' }).tap();
    await board.getByRole('button', { name: 'Rotate' }).press('Enter');
    const rings = hook.locator('circle');
    await expectAboveLeft(rings.first(), rings.last());
    await expect(start).toHaveText('G6');
    await start.press('Space');
    await expect(rotate).toBeDisabled();
    await page.setViewportSize(landscape);
    await expectAboveLeft(start, end);
    await expect(board.getByText('Hook flip-90° G6 · G6 → G5 → G4 → F4')).toBeVisible();
    await expect(end).toHaveAccessibleName('F4 preview');
    await board.getByRole('button', { name: 'Zoom in' }).tap();
    await expect(board.getByLabel('G4 preview lighthouse +3')).toBeVisible();
    await board.getByRole('button', { name: 'Fit board' }).tap();
    await board.getByRole('button', { name: 'Place Hook +7' }).tap();
    await expect(rotate).toBeEnabled();
    await expect(board.getByText('Blue 13')).toBeVisible();
    await expect(start).toHaveAccessibleName('G6 Blue port last move');
    await expect(end).toHaveAccessibleName('F4 Blue port last move');
    await expect(page.getByRole('listitem')).toHaveText(['Red · Pier 0° B1', 'Blue · Hook flip-90° G6']);
    await page.setViewportSize(portrait);
    await expect(ready).toBeInViewport({ ratio: 1 });
    await ready.tap();
    await expectAboveLeft(end, start);
    await expectAboveLeft(red, blue);
});

async function expectAboveLeft(first: Locator, second: Locator) {
    const upper = (await first.boundingBox())!;
    const lower = (await second.boundingBox())!;
    expect(upper.x).toBeLessThan(lower.x);
    expect(upper.y).toBeLessThan(lower.y);
}
