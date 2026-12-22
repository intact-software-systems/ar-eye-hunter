import { expect, test, type Page } from '@playwright/test';
import { type View } from '../src/battleship/battleship.ts';
import { coordinate, shipCells } from '../src/battleship/fleet.ts';
import { reconnect } from './players.ts';
import { observeComputer, observeViews } from './private-views.ts';
import { startParty } from './start-party.ts';

async function deploy(page: Page) {
    await page.getByRole('button', { name: 'Shuffle fleet' }).click();
    const chart = page.getByRole('group', { name: 'Your fleet' });
    const cells = await chart.getByRole('button').evaluateAll((buttons) =>
        buttons.flatMap((button) => {
            const [cell, ship] = button.getAttribute('aria-label')!.split(' ');
            return ship === 'Water' ? [] : [cell];
        })
    );
    expect(cells).toHaveLength(17);
    await page.getByRole('button', { name: 'Deploy fleet' }).click();
    return cells;
}

test('Rallar keeps each fleet private through recovery and a complete battle', async ({ browser }) => {
    test.setTimeout(120000);
    const { updates, watch } = observeViews<View>();
    const pages = await startParty(browser, /Battleship/, { watch });
    const [host, guest] = pages;
    const own = await deploy(host);
    await expect(guest.getByRole('listitem')).toHaveText('Navy deployed');
    expect(updates[1].at(-1)?.match?.position.fleet).toEqual([]);
    const targets = await deploy(guest);
    await expect(host.getByText('Your turn', { exact: true })).toBeVisible();
    await reconnect(guest);
    await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible();
    for (const [index, cell] of targets.entries()) {
        await host.getByRole('button', { name: 'Fire ' + cell, exact: true }).click();
        if (index < targets.length - 1) {
            await guest.getByRole('button', { name: 'Fire ' + coordinate(index), exact: true }).click();
        }
    }
    await expect(host.getByText('You won')).toBeVisible();
    await expect(guest.getByText('You lost')).toBeVisible();
    await guest.getByRole('button', { name: 'Your fleet' }).click();
    await expect(guest.getByRole('button', { name: / Sunk$/ })).toHaveCount(5);
    await expect(guest.getByText('5/5 sunk')).toBeVisible();
    await guest.getByRole('button', { name: 'Target waters' }).click();
    for (const [seat, page] of pages.entries()) {
        const fleet = updates[seat].at(-1)!.match!.position.fleet;
        expect(fleet.flatMap(shipCells).map(coordinate).sort()).toEqual((seat === 0 ? own : targets).sort());
        for (const update of updates[seat]) {
            if (!update.match) {
                continue;
            }
            const { position, history } = update.match;
            expect(position.fleet).toEqual(history.length > seat ? fleet : []);
            expect(Object.keys(position).sort()).toEqual(
                ['fleet', 'incoming', 'settingUp', 'shots', 'side', ...(position.result ? ['result'] : [])].sort()
            );
        }
        await expect(page.getByRole('group', { name: 'Target waters' }).locator('svg')).toHaveCount(0);
        await page.getByRole('button', { name: 'Rematch' }).click();
    }
    await expect(guest.getByText('You · Navy')).toBeVisible();
    await Promise.all(pages.map((page) => page.close()));
});

test('The Battleship worker deploys blind and plays to a result', async ({ page }) => {
    test.setTimeout(90000);
    await observeComputer(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByRole('button', { name: /Battleship/ }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await deploy(page);
    const done = page.getByRole('button', { name: 'Rematch' });
    const shot = page.getByRole('button', { name: /^Fire /, disabled: false }).first();
    await expect(shot).toBeVisible();
    const request = JSON.parse((await page.locator('body').getAttribute('data-computer'))!);
    expect(request.position).toEqual({ side: 1, fleet: [], settingUp: true, shots: [], incoming: [] });
    for (let ply = 0; ply < 100; ply++) {
        await expect(shot.or(done)).toBeVisible();
        if (await done.isVisible()) {
            break;
        }
        await shot.press('Enter');
    }
    await done.click();
    await expect(page.getByText('You · Gold')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('Resigning during Battleship setup ends the match without claiming deployment', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Battleship/ }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await expect(page.getByRole('button', { name: 'Deploy fleet' })).toBeEnabled();
    await page.getByRole('button', { name: 'Resign' }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await expect(page.getByRole('status')).toContainText('Resignation');
    await expect(page.getByText(/Fleet deployed/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Deploy fleet' })).toHaveCount(0);
});
