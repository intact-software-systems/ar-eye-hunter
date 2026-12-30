import { expect, test, type Locator } from '@playwright/test';

import { createGameNight } from '../game-night/guest-lobby.ts';
import { pairDisplay } from '../game-night/pair-display.ts';
import { addPlayers, connectTablet, readyTablet } from './knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('a Black Hole league alternates with Checkers and estimates both games', async ({ page, browser }) => {
    await createGameNight(page, 1, 'black-hole');
    await page.getByRole('button', { name: 'Tournament Night' }).click();
    await page.getByRole('button', { name: 'Open registration' }).click();
    await page.getByLabel('Tournament format').selectOption('round-robin');
    const alternate = page.getByLabel('Alternate games');
    await expect(alternate).toContainText('Black Hole and Checkers');
    await alternate.click();
    await expect(alternate).toBeChecked();
    await addPlayers(page, ['Ari', 'Bo', 'Cal']);
    const tablet = await browser.newPage();
    await connectTablet(page, tablet);
    await expect(page.getByText(/about 35 minutes from start at 10 or 15/)).toBeVisible();
    await page.getByRole('button', { name: 'Lock draw' }).click();
    await expect(page.getByText('Black Hole results')).toBeVisible();
    await expect(page.getByText('Checkers results')).toBeVisible();
    await tablet.close();
});

test('the station, host and TV show the released Black Hole board and Auto returns to the draw', async ({ page, browser }) => {
    test.setTimeout(300000);
    await createGameNight(page, 1, 'black-hole');
    await expect(page.getByRole('button', { name: 'Pair TV' })).toBeVisible({ timeout: 60000 });
    const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await pairDisplay(tv, page);
    await page.getByRole('button', { name: 'Tournament Night' }).click();
    await page.getByRole('button', { name: 'Open registration' }).click();
    await page.getByLabel('Tournament format').selectOption('winner-stays');
    await addPlayers(page, ['Ari', 'Bo', 'Cal']);
    const tablet = await browser.newPage();
    await connectTablet(page, tablet);
    await page.getByRole('button', { name: 'Lock draw' }).click();
    await page.getByRole('button', { name: 'Call match 1 · Station 1' }).click();
    await readyTablet(tablet);
    const prompt = tablet.getByText(/Red to place 1/);
    await expect(prompt).toBeVisible();
    expect(await contrast(prompt)).toBeGreaterThanOrEqual(4.5);
    const moves = 'A1 B1 B2 C1 E1 C2 C3 D1 D2 D3 D4 F3 E3 E2 F1 E4 E5 F4 F5 F6';
    for (const [index, cell] of moves.split(' ').entries()) {
        await tablet.getByRole('button', { name: cell + ' empty available' }).click();
        if (index < 19) {
            await expect(tablet.getByText('to move · Seat ' + (index % 2 ? 1 : 2))).toBeVisible();
        }
    }
    for (const screen of [tablet, page, tv]) {
        const score = screen.getByText(/Around F2 .*Red 11 .*Blue 13/);
        await expect(score).toBeVisible();
        await expect(screen.getByText('Red won', { exact: true })).toBeVisible();
        expect(await contrast(score)).toBeGreaterThanOrEqual(4.5);
        await expect(screen.getByRole('button', { name: /counted/, disabled: true })).toHaveCount(4);
        await expect(screen.getByRole('button', { name: 'F2 black hole' })).toBeDisabled();
    }
    await expect(tv.getByText(/Ari|Bo\b|Cal\b/)).toHaveCount(0);
    await expect(tv.getByText(/Around F2/)).toBeInViewport({ ratio: 1 });
    await expect(tv.getByText('Winner stays · 1 of 2 matches')).toBeVisible({ timeout: 20000 });
    await expect(tablet.getByText(/Around F2/)).toBeVisible();
    await page.getByRole('button', { name: 'Call match 2 · Station 1' }).click();
    await expect(tablet.getByRole('button', { name: 'Ready · Seat 1' })).toBeVisible();
    for (const screen of [tablet, page, tv]) {
        await expect(screen.getByRole('group', { name: 'Black Hole board' })).toHaveCount(0);
    }
    await Promise.all([tablet.close(), tv.close()]);
});

function contrast(text: Locator) {
    return text.evaluate((element) => {
        function luminance(rgb: string) {
            const [red, green, blue] = Array.from(rgb.matchAll(/\d+/g), ([value]) => {
                const channel = Number(value) / 255;
                return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
        }
        const ink = luminance(getComputedStyle(element).color);
        for (let node: Element | null = element; node; node = node.parentElement) {
            const background = getComputedStyle(node).backgroundColor;
            if (background.startsWith('rgb(')) {
                const paper = luminance(background);
                return (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05);
            }
        }
        throw new Error('Missing opaque background.');
    });
}
