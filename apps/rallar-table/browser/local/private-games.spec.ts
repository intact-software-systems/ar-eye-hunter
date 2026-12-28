import {
    expect,
    test,
    type Page
} from '@playwright/test';

interface PrivateGame {
    readonly game: 'Dominoes' | 'Battleship';
    readonly layout: string;
    readonly shuffle?: number;
}

async function startPrivate(page: Page, { game, layout, shuffle = 0xffffffff }: PrivateGame) {
    await page.route((url) => url.pathname.startsWith('/api/'), (route) => route.abort());
    await page.routeWebSocket(/.*/, (socket) => socket.close());
    await page.goto('/');
    await page.getByRole('button', { name: new RegExp(game) }).click();
    await page.getByRole('button', { name: 'Same Screen', exact: true }).click();
    await expect(page.getByText(/TV.*Pass and play/)).toBeVisible();
    await page.getByRole('button', { name: layout, exact: true }).click();
    await page.context().setOffline(true);
    await page.evaluate((seed) => {
        // Keep the double-six set in order and deploy the two fleets at opposite corners.
        const random = crypto.getRandomValues.bind(crypto);
        crypto.getRandomValues = (values) => values instanceof Uint32Array ? values.fill(seed) : random(values);
        let samples = 0;
        Math.random = () => samples++ < 5 ? 0 : 0.9999;
    }, shuffle);
    await page.getByRole('button', { name: /Start game/ }).click();
    await expectCover(page, 1);
}

async function expectPrivateContentRemoved(page: Page) {
    const body = page.locator('body');
    const secrets = /Your hand|Your fleet|Tile \d|Carrier|Fire [A-J]|Target waters|Dominoes board/;
    expect(await body.innerHTML()).not.toMatch(secrets);
    expect(await body.ariaSnapshot()).not.toMatch(secrets);
}

async function expectCover(page: Page, player: number) {
    await expect(page.getByRole('status')).toHaveText('Pass to Player ' + player);
    await expect(page.getByText(/look away/)).toBeVisible();
    await expectPrivateContentRemoved(page);
    const stored = await page.evaluate(() =>
        JSON.stringify([history.state, location.href, localStorage, sessionStorage])
    );
    const logs = (await page.consoleMessages()).map((message) => message.text()).join(' ');
    expect(stored + logs).not.toMatch(
        /0,5,10,13,16|159,168,177,176,185|\[0,0\],\[0,1\]|\[1,1\],\[1,2\]|A1 Carrier|Tile 1–1/
    );
}

function ready(page: Page) {
    return page.getByRole('button', { name: /^Ready/ });
}

for (const layout of ['Tabletop', 'Pass and play', 'Couch']) {
    test(layout + ' keeps each hand private through draws, a pass and resignation', async ({ page }) => {
        await startPrivate(page, { game: 'Dominoes', layout });
        const oldReady = await ready(page).elementHandle();
        await ready(page).click();
        const hand = page.getByRole('group', { name: 'Your hand' });
        await expect(hand.getByRole('button')).toHaveCount(7);
        expect(await page.locator('body').ariaSnapshot()).not.toContain('1–1');
        await page.getByLabel('Tile 0–0').dblclick();
        await oldReady.evaluate((button) => {
            if (button instanceof HTMLElement) {
                button.click();
            }
        });
        await expectCover(page, 2);
        await ready(page).click();
        await expect(page.getByLabel('Tile 1–1')).toBeVisible();
        expect(await page.locator('body').innerHTML()).not.toContain('0–6');
        await page.getByRole('button', { name: 'Draw tile' }).click();
        await expect(hand.getByRole('button')).toHaveCount(8);
        await expect(page.getByLabel('Tile 2–3')).toBeVisible();
        for (let i = 0; i < 13; i++) {
            await page.getByRole('button', { name: 'Draw tile' }).click();
        }
        await page.getByRole('button', { name: 'Pass', exact: true }).click();
        await expectCover(page, 1);
        await ready(page).click();
        await expect(hand.getByRole('button')).toHaveCount(6);
        await page.getByLabel('Tile 0–1').click();
        await expect(page.getByRole('button', { name: 'Tabletop' })).toBeDisabled();
        await page.goBack();
        await page.getByRole('button', { name: 'Stay' }).click();
        await expectCover(page, 1);
        await ready(page).click();
        await expect(page.getByRole('button', { name: 'Play left' })).toBeVisible();
        await page.getByRole('button', { name: 'Cancel' }).click();
        await page.getByRole('button', { name: 'Resign', exact: true }).click();
        await expectPrivateContentRemoved(page);
        await page.getByRole('button', { name: 'Confirm resignation' }).click();
        await expect(page.getByRole('status')).toContainText('Player 2 won');
        await expectPrivateContentRemoved(page);
        await page.getByRole('button', { name: 'Rematch' }).click();
        await expectCover(page, 2);
    });

    test(layout + ' hides deployment and shots between captains', async ({ page }) => {
        await startPrivate(page, { game: 'Battleship', layout });
        await ready(page).click();
        await expect(page.getByLabel('A1 Carrier')).toBeVisible();
        const deploy = page.getByRole('button', { name: 'Deploy fleet' });
        await deploy.click();
        await expectCover(page, 2);
        await ready(page).click();
        await expect(page.getByLabel('A1 Water')).toBeVisible();
        await expect(page.getByLabel('J10 Carrier')).toBeVisible();
        await deploy.click();
        await expectCover(page, 1);
        await ready(page).click();
        expect(await page.locator('body').ariaSnapshot()).not.toContain('Carrier');
        await page.getByRole('button', { name: 'Your fleet' }).click();
        await expect(page.getByLabel('J10 Water')).toBeVisible();
        await expect(page.getByLabel('A1 Carrier')).toBeVisible();
        await page.getByRole('button', { name: 'Target waters' }).click();
        await page.getByLabel('Fire J10').click();
        await expectCover(page, 2);
        await ready(page).click();
        await page.getByRole('button', { name: 'Your fleet' }).click();
        await expect(page.getByLabel('J10 Carrier Hit')).toBeVisible();
    });
}

test('hide, page restore, layout changes and cancelled navigation require fresh Ready', async ({ page }) => {
    await startPrivate(page, { game: 'Battleship', layout: 'Tabletop' });
    await ready(page).click();
    await expect(page.getByLabel('A1 Carrier')).toBeVisible();
    await page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await expectCover(page, 1);
    await ready(page).click();
    await expect(page.getByLabel('A1 Carrier')).toBeVisible();
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        Reflect.deleteProperty(document, 'hidden');
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await expectCover(page, 1);
    await ready(page).click();
    await page.getByRole('button', { name: 'Couch' }).click();
    await expectCover(page, 1);
    await ready(page).click();
    await page.goBack();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectPrivateContentRemoved(page);
    await page.getByRole('button', { name: 'Stay' }).click();
    await expectCover(page, 1);
    await ready(page).click();
    await expect(page.getByLabel('A1 Carrier')).toBeVisible();
    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.goBack();
    await expectCover(page, 1);
});

test('going out never reveals the losing hand', async ({ page }) => {
    await startPrivate(page, { game: 'Dominoes', layout: 'Couch', shuffle: Math.floor(0.09 * 2 ** 32) });
    for (const tile of ['1–5', '1–2', '0–5', '0–0', '0–3', '1–3', '1–1', '1–4', '4–4', '2–2', '0–4', '2–3', '0–6']) {
        await ready(page).click();
        await page.getByLabel('Tile ' + tile).click();
    }
    await expect(page.getByRole('status')).toContainText('Player 1 won');
    await expectPrivateContentRemoved(page);
});

test('sinking the last ship leaves only the public result and move list', async ({ page }) => {
    test.slow();
    await startPrivate(page, { game: 'Battleship', layout: 'Pass and play' });
    for (const player of [1, 2]) {
        await expectCover(page, player);
        await ready(page).click();
        await page.getByRole('button', { name: 'Deploy fleet' }).click();
    }
    const targets = [
        'F10',
        'G10',
        'H10',
        'I10',
        'J10',
        'G9',
        'H9',
        'I9',
        'J9',
        'H8',
        'I8',
        'J8',
        'H7',
        'I7',
        'J7',
        'I6',
        'J6'
    ];
    for (const [index, target] of targets.entries()) {
        await ready(page).click();
        await page.getByLabel('Fire ' + target, { exact: true }).click();
        if (index + 1 < targets.length) {
            await ready(page).click();
            const miss = (index < 10 ? 'C' : 'D') + (index % 10 + 1);
            await page.getByLabel('Fire ' + miss, { exact: true }).click();
        }
    }
    await expect(page.getByRole('status')).toContainText('Player 1 won');
    await expectPrivateContentRemoved(page);
});
