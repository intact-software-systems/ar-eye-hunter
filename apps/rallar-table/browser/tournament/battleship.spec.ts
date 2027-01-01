import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { coordinate } from '../../src/battleship/fleet.ts';
import { deployFleet } from '../battleship/deploy-fleet.ts';
import { createGameNight } from '../game-night/guest-lobby.ts';
import { pairDisplay } from '../game-night/pair-display.ts';
import { expectTextContrast } from './expect-text-contrast.ts';
import {
    addPlayers,
    connectTablet,
    readyTablet
} from './knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('Battleship covers private station turns and leaves only public shots at the finish', async ({ page: host, browser }) => {
    test.setTimeout(180000);
    await createGameNight(host, 1, 'battleship');
    const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const tablet = await browser.newPage();
    try {
        await pairDisplay(tv, host);
        await host.getByRole('button', { name: 'Tournament Night' }).click();
        await host.getByRole('button', { name: 'Open registration' }).click();
        await host.getByLabel('Tournament format').selectOption('winner-stays');
        await addPlayers(host, ['Ari', 'Bo']);
        await connectTablet(host, tablet);
        await host.getByRole('button', { name: 'Lock draw' }).click();
        await host.getByLabel('TV view').selectOption('1');
        await host.getByRole('button', { name: 'Call match 1 · Station 1' }).click();
        await readyTablet(tablet);
        await expectTextContrast(tablet.getByRole('button', { name: 'Ready for turn · Seat 1' }));

        await revealTurn(tablet, 1);
        const ship = tablet.getByRole('combobox', { name: 'Ship' });
        const rotate = tablet.getByRole('button', { name: 'Rotate' });
        await ship.selectOption({ label: 'Patrol · 2' });
        await tablet.getByRole('button', { name: 'Shuffle fleet' }).click();
        await rotate.click();
        const direction = await rotate.innerText();
        const draft = await readFleet(tablet);
        await tablet.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
        await revealTurn(tablet, 1);
        await expect(ship.getByRole('option', { selected: true })).toHaveText('Patrol · 2');
        await expect(rotate).toHaveText(direction);
        expect(await readFleet(tablet) === draft).toBe(true);
        await tablet.getByRole('button', { name: 'Deploy fleet' }).click();

        await revealTurn(tablet, 2);
        await expect(ship.getByRole('option', { selected: true })).toHaveText('Carrier · 5');
        for (const screen of [host, tv]) {
            await expectTextContrast(screen.getByText('Deploying fleets'));
            await expectNoPrivateBoard(screen);
        }
        const gold = await deployFleet(tablet);
        await expect(tablet.getByRole('button', { name: 'Ready for turn · Seat 1' })).toBeVisible();
        await tablet.reload();
        const first = coordinate(gold.targets[0].cell);
        for (const [index, target] of gold.targets.entries()) {
            await revealTurn(tablet, 1);
            if (index === 0) {
                await tablet.getByRole('button', { name: 'Your fleet' }).click();
                expect(await readFleet(tablet) === draft).toBe(true);
                await tablet.getByRole('button', { name: 'Target waters' }).click();
            }
            if (index === 1) {
                await expect(tablet.getByRole('button', { name: first + ' Hit', exact: true })).toBeDisabled();
            }
            await tablet.getByRole('button', { name: 'Fire ' + coordinate(target.cell), exact: true }).click();
            if (index === gold.targets.length - 1) {
                break;
            }

            await revealTurn(tablet, 2);
            if (index === 0) {
                for (const screen of [host, tv]) {
                    await expect(screen.getByRole('button', { name: first + ' Hit', exact: true })).toBeDisabled();
                    await expectNoPrivateBoard(screen);
                }
            }
            await tablet.getByRole('button', { name: 'Fire ' + coordinate(index), exact: true }).click();
        }

        await expect(host.getByText('Champion · Ari', { exact: true })).toBeVisible();
        await expect(tv.getByText('Champion · Player 1', { exact: true })).toBeInViewport();
        for (const screen of [tablet, host, tv]) {
            await expect(screen.getByText('Navy won', { exact: true })).toBeVisible();
            await expectNoPrivateBoard(screen);
            for (const name of ['Navy shots', 'Gold shots']) {
                await screen.getByRole('button', { name }).click();
                const chart = screen.getByRole('group', { name });
                await expect(chart.getByRole('button', { disabled: true })).toHaveCount(100);
                const fired = name === 'Navy shots' ? 17 : 16;
                await expect(chart.getByRole('button', { name: / (Hit|Sunk|Miss)$/ })).toHaveCount(fired);
            }
        }
    }
    finally {
        await Promise.all([tablet.close(), tv.close()]);
    }
});

async function revealTurn(tablet: Page, seat: 1 | 2) {
    const ready = tablet.getByRole('button', { name: 'Ready for turn · Seat ' + seat });
    await expect(ready).toBeEnabled();
    await expectNoPrivateBoard(tablet);
    await ready.click();
}

async function expectNoPrivateBoard(screen: Page) {
    const privateControls = /Deploy fleet|Shuffle fleet|Your fleet|Target waters|Fire [A-J]|Carrier/;
    await expect(screen.getByRole('button', { name: privateControls, includeHidden: true })).toHaveCount(0);
}

async function readFleet(tablet: Page) {
    const fleet = tablet.getByRole('group', { name: 'Your fleet' });
    await expect(fleet).toBeVisible();
    return fleet.getByRole('button').evaluateAll((cells) =>
        cells.map((cell) => cell.getAttribute('aria-label')).join()
    );
}
