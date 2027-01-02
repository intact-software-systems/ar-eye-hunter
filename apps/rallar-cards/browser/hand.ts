import { expect, type Page } from '@playwright/test';

/** Deals on one of the pages and checks that the four hands make one whole deck. */
export async function dealAndCheck(players: readonly Page[], button = 'Deal cards') {
    await players[0].getByRole('button', { name: button }).click();
    await expectWholeDeck(players);
}

async function expectWholeDeck(players: readonly Page[]) {
    for (const player of players) {
        await expect(handButtons(player)).toHaveCount(13, { timeout: 25000 });
    }
    const hands = await Promise.all(players.map(readHand));
    expect(new Set(hands.flat()).size).toBe(52);
}

export function handButtons(page: Page) {
    return page.getByRole('group', { name: 'Your hand' }).getByRole('button');
}

export function readHand(page: Page): Promise<string[]> {
    return handButtons(page).evaluateAll((cards) => cards.map((card) => card.getAttribute('aria-label')!));
}

/** Selects the first three cards of the hand and returns them. */
export async function selectPass(page: Page): Promise<readonly string[]> {
    const names = (await readHand(page)).slice(0, 3);
    for (const [index, name] of names.entries()) {
        await page.getByRole('button', { name, exact: true }).click();
        await expect(page.getByRole('status').filter({ hasText: (index + 1) + ' of 3' })).toBeVisible();
    }
    return names;
}

/** All four pass at the same moment, and each page then holds what the seat `offset` before it gave. */
export async function passCards(players: readonly Page[], offset: 1 | 2 | 3) {
    const passed = await Promise.all(players.map(selectPass));
    await Promise.all(players.map((player) => player.getByRole('button', { name: 'Confirm pass' }).click()));
    for (const player of players) {
        await expect(player.getByText('Whoever has the 2 of clubs starts')).toBeVisible();
    }
    await expectWholeDeck(players);
    const order = await readSeats(players);
    for (const [index, seat] of order.entries()) {
        const receiver = order.indexOf((seat + offset) % 4);
        expect(await readHand(players[receiver])).toEqual(expect.arrayContaining([...passed[index]]));
    }
}

/** The seat of each page, counted from zero clockwise. */
export function readSeats(players: readonly Page[]): Promise<number[]> {
    return Promise.all(players.map(async (player) => {
        const label = await player.getByText(/You are /).innerText();
        return ['South', 'West', 'North', 'East'].findIndex((name) => label.endsWith(name));
    }));
}

export async function playTrick(players: readonly Page[]) {
    for (let play = 0; play < 4; play++) {
        await playCard(await waitForTurn(players));
    }
}

export function waitForTurn(players: readonly Page[]): Promise<Page> {
    return Promise.any(players.map(async (player) => {
        await player.getByText('Your turn', { exact: true }).waitFor({ timeout: 20000 });
        return player;
    }));
}

/** Tries the cards of the hand until the page takes one, as a player does who does not know the rules. */
export async function playCard(player: Page) {
    const hand = handButtons(player);
    const count = await hand.count();
    const play = player.getByRole('button', { name: 'Play card' });
    for (let index = 0; index < count && await play.isDisabled(); index++) {
        await hand.nth(index).click();
    }
    await play.click();
    await expect(hand).toHaveCount(count - 1);
}
