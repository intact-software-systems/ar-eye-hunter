import { expect, type Page } from '@playwright/test';

import type { BeaconCourse } from '../../rallar-party/public-description.ts';

export async function host(page: Page, course?: BeaconCourse) {
    await page.goto('/');
    await expect(page.getByText(/Host with a temporary account/)).toBeVisible();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await page.getByLabel('Display name').fill('Alex');
    if (course) {
        await page.getByLabel('Course').selectOption(course);
    }
    await page.getByRole('button', { name: 'Host Game Night' }).click();
}

export async function join(page: Page, invitation: string, name: string) {
    await page.goto(invitation);
    await page.getByLabel('Display name').fill(name);
    await page.getByRole('button', { name: 'Join Game Night' }).click();
    await expect(page.getByText('You joined as a guest.')).toBeVisible();
    expect(new URL(page.url()).hash === '').toBe(true);
}

export async function takeSeat(page: Page, activity: string) {
    await page.getByRole('button', { name: 'Play ' + activity }).click();
    await page.getByRole('button', { name: 'Take seat' }).click();
    await expect(page.getByRole('button', { name: 'Open ' + activity })).toBeEnabled();
}

/** Hosts an evening and seats both players for Checkers. Gives the second player's page. */
export async function seatBoth(page: Page, guest: Page): Promise<Page> {
    await host(page);
    await page.getByText('Invite players').click();
    await join(guest, await page.getByLabel('Private link').inputValue(), 'Bea');
    await takeSeat(page, 'Checkers');
    await takeSeat(guest, 'Checkers');
    return guest;
}

export interface CheckersPlayers {
    readonly red: Page;
    readonly ivory: Page;
}

/** Opens the court on both pages; the first player on it plays Red and begins. */
export async function openCheckers(page: Page, guest: Page): Promise<CheckersPlayers> {
    for (const player of [page, guest]) {
        await player.getByRole('button', { name: 'Open Checkers' }).click();
        await expect(player.getByRole('link', { name: 'Return to Game Night' })).toBeVisible();
        expect(new URL(player.url()).hash === '').toBe(true);
        expect(new URL(player.url()).origin).toBe('http://127.0.0.1:5281');
        expect(new URL(player.url()).pathname).toBe('/checkers-court');
    }
    await Promise.race([page, guest].map((player) => player.getByText('Your turn', { exact: true }).waitFor()));
    return await page.getByText('Your turn', { exact: true }).isVisible()
        ? { red: page, ivory: guest }
        : { red: guest, ivory: page };
}

export async function moveChecker(player: Page, from: string, to: string) {
    for (const square of [from, to]) {
        await player.getByRole('button', { name: new RegExp('^' + square + ' ') }).click();
    }
}

/** The loser resigns, and both pages confirm the result by themselves. */
export async function resignCheckers(winner: Page, loser: Page) {
    await loser.getByRole('button', { name: 'Resign', exact: true }).click();
    await loser.getByRole('button', { name: 'Confirm resignation' }).click();
    await expect(winner.getByText('You won')).toBeVisible();
    await expect(loser.getByText('You lost')).toBeVisible();
    for (const player of [winner, loser]) {
        await expect(player.getByText('Both players confirmed the result.')).toBeVisible();
    }
}

export async function returnToNight(players: readonly Page[]) {
    for (const player of players) {
        await player.getByRole('link', { name: 'Return to Game Night' }).click();
        await expect(player.getByText('2 of 2 seats taken')).toBeVisible();
        expect(new URL(player.url()).origin).toBe('http://127.0.0.1:5481');
    }
}

export async function playCheckers(page: Page, guest: Page) {
    const { red: winner, ivory: loser } = await openCheckers(page, guest);
    await moveChecker(winner, 'c3', 'd4');
    await expect(loser.getByText('Your turn', { exact: true })).toBeVisible();
    await resignCheckers(winner, loser);
    await returnToNight([winner, loser]);
    return { winner, loser };
}

export async function pairTelevision(page: Page, tv: Page) {
    const code = tv.getByLabel('Pairing code');
    await expect.poll(async () => /^\d{6}$/.test(await code.innerText())).toBe(true);
    await page.getByLabel('TV code').fill(await code.innerText());
    await page.getByRole('button', { name: 'Connect TV', exact: true }).click();
    await expect(tv.getByRole('heading', { name: 'Checkers' })).toBeVisible();
    await expect(tv.getByRole('button')).toHaveCount(0);
}
