import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    createInvitation,
    reconnect,
    register
} from '../players.ts';

const phone = { width: 320, height: 700 };
const intersections = /^[A-HJ-T](?:1[0-9]|[1-9]), /;

for (
    const { name, count, middle, corner } of [
        { name: '13×13 Go', count: 169, middle: 'G7', corner: 'N13' },
        { name: '19×19 Go', count: 361, middle: 'K10', corner: 'T19' }
    ]
) {
    const title = new RegExp(name);

    test(name + ' enlarges intersections on a large desktop and restores their size', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 1080 });
        await page.goto('/');
        await page.getByRole('button', { name: title }).click();
        await page.getByRole('button', { name: /Start game/ }).click();
        const centre = page.getByLabel(middle + ', empty');
        const readWidth = () => centre.evaluate((point) => point.getBoundingClientRect().width);
        const width = await readWidth();

        await page.getByRole('button', { name: 'Zoom in' }).click();
        await expect.poll(readWidth).toBeGreaterThan(width);
        await page.getByRole('button', { name: 'Zoom out' }).click();
        await expect.poll(readWidth).toBe(width);
    });

    test.describe(name + ' on a phone without WebGL', () => {
        test.use({ hasTouch: true, viewport: phone, reducedMotion: 'reduce' });

        test('zooms, scores offline against the computer and plays White after rematch', async ({ page }) => {
            test.setTimeout(120000);
            await page.addInitScript(() => {
                HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
                    apply(getContext, canvas, args) {
                        return args[0].startsWith('webgl') ? null : Reflect.apply(getContext, canvas, args);
                    }
                });
            });
            await page.route('/api/**', (route) => route.abort());
            await page.goto('/');
            await expect(page.getByRole('button', { name: /9×9 Go/ })).toBeVisible();
            const card = page.getByRole('button', { name: title });
            await expect(card).toBeVisible();
            await card.tap();
            await expect(page.getByRole('heading', { name: title })).toBeVisible();
            await page.getByRole('button', { name: /Start game/ }).tap();
            const board = page.getByRole('group', { name: /Go board/ });
            await expect(board.getByRole('button', { name: intersections })).toHaveCount(count);
            await expect(board.locator('canvas')).toBeHidden();
            await expect(page.getByText('You · Black')).toBeVisible();
            const centre = board.getByLabel(middle + ', empty');
            const width = await centre.evaluate((point) => point.getBoundingClientRect().width);
            await page.getByRole('button', { name: /Zoom in/ }).tap();
            await expect.poll(() => centre.evaluate((point) => point.getBoundingClientRect().width)).toBeGreaterThan(
                width
            );
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(phone.width);
            await expect(page.getByText('No moves yet')).toBeVisible();
            await centre.tap();
            await expect(board.getByLabel(middle + ', Black')).toBeVisible();
            await page.getByRole('button', { name: /Zoom out/ }).tap();
            const moves = page.getByRole('listitem');
            await expect(moves).toHaveText(['Black · ' + middle, /^White · [A-HJ-T]\d+$/]);

            const pass = board.getByRole('button', { name: 'Pass', disabled: false });
            const agree = board.getByRole('button', { name: 'Agree score', disabled: false });
            for (let turn = 0; turn <= count; turn++) {
                await expect(pass.or(agree)).toBeVisible();
                if (await agree.isVisible()) {
                    break;
                }
                await pass.press('Enter');
            }
            await agree.tap();
            await expect(page.getByRole('status')).toContainText('White by');
            await page.getByRole('button', { name: 'Rematch' }).tap();
            await expect(page.getByRole('heading', { name: title })).toBeVisible();
            await expect(page.getByText('You · White')).toBeVisible();
            await expect(moves).toHaveCount(1);
            await expect(board.getByRole('button', { name: /, empty$/ })).toHaveCount(count - 1);
            const reply = board.getByRole('button', {
                name: new RegExp('^(' + corner + '|A1), empty$'),
                disabled: false
            }).first();
            const coordinate = await reply.getAttribute('aria-label');
            await reply.tap();
            await expect(moves).toHaveText([/^Black · /, 'White · ' + coordinate?.split(',')[0], /^Black · /]);
            await page.getByRole('button', { name: 'Resign' }).tap();
            await page.getByRole('button', { name: 'Confirm resignation' }).tap();
            await expect(page.getByRole('status')).toContainText('You lost');
        });
    });

    test(
        name + ' friends recover an interrupted turn, capture, dispute the score and reverse seats',
        async ({ browser }) => {
            test.setTimeout(90000);
            const black = await browser.newPage();
            const white = await browser.newPage({ hasTouch: true, viewport: phone });
            let interrupt = false;
            await white.routeWebSocket('/table-play', (socket) => {
                const referee = socket.connectToServer();
                referee.onMessage((message) => {
                    if (!interrupt) {
                        socket.send(message);
                    }
                });
            });
            const { link, code } = await createInvitation(black, title);
            await black.getByRole('button', { name: 'Ready' }).click();
            await white.goto(link);
            await register(white);
            await white.getByLabel('Join code').fill(code);
            await white.getByRole('button', { name: 'Join table' }).tap();
            await expect(white.getByRole('heading', { name: title })).toBeVisible();
            await white.getByRole('button', { name: 'Ready' }).tap();
            await expect(black.getByText('You · Black')).toBeVisible();
            await expect(white.getByText('You · White')).toBeVisible();
            await expect(black.getByRole('group', { name: /Go board/ }).locator('canvas')).toBeVisible();
            await expect(white.getByLabel('B1, empty')).toBeDisabled();
            await black.getByLabel('C1, empty').click();
            await expect(white.getByLabel('B1, empty')).toBeEnabled();

            interrupt = true;
            await white.getByLabel('B1, empty').tap();
            const opening = ['Black · C1', 'White · B1'];
            await expect(black.getByRole('listitem')).toHaveText(opening);
            await expect(white.getByRole('listitem')).toHaveText(['Black · C1']);
            await expect(white.getByLabel('A2, empty')).toBeDisabled();
            interrupt = false;
            await reconnect(white);
            await expect(white.getByText('Friend’s turn', { exact: true })).toBeVisible();
            await expect(black.getByText('Your turn', { exact: true })).toBeVisible();
            await expect(white.getByRole('listitem')).toHaveText(opening);
            expect(await readIntersections(white, count)).toEqual(await readIntersections(black, count));

            await black.getByLabel('B2, empty').click();
            await white.getByLabel('A2, empty').tap();
            await black.getByLabel('A1, empty').click();
            await expect(white.getByLabel('B1, empty')).toBeDisabled();
            await white.getByRole('button', { name: 'Pass' }).tap();
            await black.getByRole('button', { name: 'Pass' }).click();
            await white.getByLabel('A1, Black').tap();
            await expect(black.getByLabel(/A1, Black, marked dead/)).toBeEnabled();
            await reconnect(black);
            await expect(black.getByLabel(/A1, Black, marked dead/)).toBeEnabled();
            await black.getByRole('button', { name: 'Resume play' }).click();
            await expect(white.getByLabel('A1, Black', { exact: true })).toBeVisible();
            await black.getByLabel(middle + ', empty').click();
            await white.getByLabel(corner + ', empty').tap();
            await black.getByRole('button', { name: 'Pass' }).click();
            await white.getByRole('button', { name: 'Pass' }).tap();
            await black.getByRole('button', { name: 'Agree score' }).click();
            await expect(white.getByText(/One approval/)).toBeVisible();
            await white.getByRole('button', { name: 'Agree score' }).tap();
            for (const player of [black, white]) {
                await expect(player.getByRole('status')).toContainText('Black 5 · White 9.5 · White by 4.5');
                await player.getByRole('button', { name: 'Rematch', exact: true }).click();
            }
            await expect(white.getByText('You · Black')).toBeVisible();
            await expect(black.getByText('You · White')).toBeVisible();
            for (const player of [black, white]) {
                await expect(player.getByRole('heading', { name: title })).toBeVisible();
                await expect(player.getByRole('button', { name: /, empty$/ })).toHaveCount(count);
                await expect(player.getByText('No moves yet')).toBeVisible();
            }
            await white.getByRole('button', { name: 'Resign' }).tap();
            await white.getByRole('button', { name: 'Confirm resignation' }).tap();
            await expect(black.getByRole('status')).toContainText('You won');
            await white.close();
            await black.close();
        }
    );
}

test('19×19 Go keeps K10 centred when marking a vertical group dead on a phone', async ({ browser }) => {
    test.setTimeout(90000);
    const black = await browser.newPage();
    const white = await browser.newPage({ hasTouch: true, viewport: phone });
    const { link, code } = await createInvitation(black, /19×19 Go/);
    await black.getByRole('button', { name: 'Ready' }).click();
    await white.goto(link);
    await register(white);
    await white.getByLabel('Join code').fill(code);
    await white.getByRole('button', { name: 'Join table' }).tap();
    await white.getByRole('button', { name: 'Ready' }).tap();

    for (let row = 19; row >= 10; row--) {
        await black.getByLabel('A' + row + ', empty').click();
        await white.getByRole('button', { name: 'Pass' }).tap();
    }
    await black.getByRole('button', { name: 'Pass' }).click();
    await expect(white.getByRole('button', { name: 'Agree score' })).toBeEnabled();
    const centre = white.getByLabel('K10, empty');
    const readCentre = () => centre.evaluate((point: HTMLElement) => point.offsetTop + point.offsetHeight / 2);
    const before = await readCentre();
    await white.getByLabel('A19, Black').tap();
    await expect(white.getByLabel(/A10, Black, marked dead/)).toBeVisible();
    expect(await readCentre()).toBe(before);
    await white.close();
    await black.close();
});

async function readIntersections(page: Page, count: number) {
    const points = page.getByRole('button', { name: intersections });
    await expect(points).toHaveCount(count);
    return points.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')).sort());
}
