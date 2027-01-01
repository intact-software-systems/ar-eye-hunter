import { expect, type Page } from '@playwright/test';
export async function dealAndCheck(players: readonly Page[]) {
    await players[0].getByRole('button', { name: 'Deal cards' }).click();
    const hands = players.map(handButtons);
    for (const hand of hands) {
        await expect(hand).toHaveCount(13, { timeout: 25000 });
    }
    const deck = await Promise.all(
        hands.map((hand) => hand.evaluateAll((cards) => cards.map((card) => card.getAttribute('aria-label'))))
    );
    expect(new Set(deck.flat()).size).toBe(52);
}

function handButtons(page: Page) {
    return page.getByRole('group', { name: 'Your hand' }).getByRole('button');
}

export async function selectPass(page: Page) {
    const hand = handButtons(page);
    const names = await hand.evaluateAll((cards) => cards.map((card) => card.getAttribute('aria-label')!));
    const suitLength = (name: string) =>
        names.filter((other) => other.split(' of ')[1] === name.split(' of ')[1]).length;
    // The recovery deal gives each player a single suit once everyone passes the shortest one.
    const shortest = names.toSorted((a, b) => suitLength(a) - suitLength(b)).slice(0, 3);
    for (const [index, name] of shortest.entries()) {
        await page.getByRole('button', { name, exact: true }).click();
        await expect(page.getByRole('status').filter({ hasText: (index + 1) + ' of 3' })).toBeVisible();
    }
}

export async function playTrick(players: readonly Page[]) {
    for (let play = 0; play < 4; play++) {
        const leader = await Promise.any(players.map(async (player) => {
            await player.getByText('Your turn', { exact: true }).waitFor({ timeout: 20000 });
            return player;
        }));
        const cards = leader.getByRole('group', { name: 'Your hand' });
        const clubs = cards.getByRole('button', { name: /of clubs/ });
        if (play === 0) {
            await cards.getByRole('button', { name: '2 of clubs', exact: true }).click();
        }
        else if (await clubs.count()) {
            await clubs.first().click();
        }
        else {
            const legal = cards.getByRole('button', { name: /diamonds|^(?!Queen).*spades/ });
            await (await legal.count() ? legal : handButtons(leader)).first().click();
        }
        await leader.getByRole('button', { name: 'Play card' }).click();
        await expect(cards.getByRole('button')).toHaveCount(12);
    }
}
