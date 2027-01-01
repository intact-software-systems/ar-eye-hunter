import { expect, type Page } from '@playwright/test';

const open = (page: Page) => page.getByRole('button', { name: /^Open Beacon Dash/ });

export async function startBeaconCourt(players: readonly Page[]) {
    for (const player of players) {
        await player.getByRole('button', { name: /^Play Beacon Dash/ }).click();
        await player.getByRole('button', { name: 'Take seat' }).click();
        await expect(open(player)).toBeVisible();
        if (player !== players.at(-1)) {
            await expect(open(player)).toBeDisabled();
        }
    }
    for (const player of players) {
        await open(player).click();
        await player.getByRole('button', { name: 'Keyboard ready' }).click();
        expect(new URL(player.url()).pathname).toBe('/beacon-dash');
        await expect(player.getByText(/Invite players|Arena audience/)).toHaveCount(0);
    }
    await players[0].getByRole('button', { name: 'Start race' }).click();
    await expect(players[0].getByTestId('beacon-progress')).toBeVisible();
}

export async function playBeaconCourt(players: readonly Page[], tv: Page, totals: Map<Page, number>) {
    await startBeaconCourt(players);
    const [first] = players;
    const target = await first.getByTestId('beacon-target').innerText();
    await first.getByRole('textbox', { name: 'Type the word' }).pressSequentially(target);
    await expect(first.getByTestId('beacon-progress')).toContainText('Confirmed · 1');
    await first.reload();
    await expect(first.getByTestId('beacon-progress')).toContainText('Confirmed · 1');
    for (let heat = 1; heat < 5; heat++) {
        await expect(first.getByText('Heat ' + heat + ' / 5')).toBeVisible();
        await first.getByRole('button', { name: 'Next heat' }).click();
        await expect(tv.getByText(/Confirmed ·|Heat |Type the word/)).toHaveCount(0);
    }
    for (const player of players) {
        await expect(player.getByText('Final standings')).toBeVisible();
        await expect(player.getByText('Play again')).toHaveCount(0);
        await player.getByRole('link', { name: 'Return to Game Night' }).click();
        await expect(player.getByRole('region', { name: 'Table 4' })).toContainText(
            players.length + ' of ' + players.length
        );
        totals.set(player, totals.get(player)! + players.length - (player === first ? 1 : 2));
    }
    const replayed = Promise.withResolvers<number>();
    await first.route('**/event/launch/collect', async (route) => {
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        replayed.resolve((await route.fetch()).status());
        await route.fulfill({ response });
    }, { times: 1 });
    await first.getByRole('button', { name: /^Collect Beacon Dash/ }).click();
    expect(await replayed.promise).toBe(200);
    await expect(tv.getByText('Result confirmed')).toHaveCount(1);
    await first.getByRole('button', { name: /^Release Beacon Dash/ }).click();
    await expect(tv.getByText('Table 4 · Round 2')).toBeVisible();
}
