import { expect, type Page } from '@playwright/test';

const open = (page: Page) => page.getByRole('button', { name: /^Open Beacon Dash/ });
const startButton = (page: Page) => page.getByRole('button', { name: 'Start race' });

/** Every player takes a seat and opens the court in Party. Any of them may start once two are there. */
export async function openBeaconCourt(players: readonly Page[]) {
    for (const player of players) {
        await player.getByRole('button', { name: /^Play Beacon Dash/ }).click();
        await player.getByRole('button', { name: 'Take seat' }).click();
        await expect(open(player)).toBeVisible();
        await expect(open(player)).toBeEnabled();
    }
    for (const [index, player] of players.entries()) {
        await open(player).click();
        await expect(player.getByText('Players here · ' + (index + 1))).toBeVisible();
        expect(new URL(player.url()).pathname).toBe('/beacon-dash');
        await expect(player.getByText(/Invite players|Arena audience/)).toHaveCount(0);
        if (index === 0) {
            await expect(startButton(player)).toBeDisabled();
        }
    }
}

export async function startBeaconCourt(players: readonly Page[]) {
    await openBeaconCourt(players);
    await expect(players[0].getByText('Players here · ' + players.length)).toBeVisible();
    await startButton(players[players.length - 1]).click();
    for (const player of players) {
        await expect(player.getByText('Heat 1 / 5')).toBeVisible();
        await expect(player.getByTestId('beacon-progress')).toBeVisible();
    }
}

/** The first player lights one window and reloads. The others light none, and share the second rank. */
export async function raceBeaconCourt(players: readonly Page[], tv?: Page) {
    const [first] = players;
    const target = await first.getByTestId('beacon-target').innerText();
    await first.getByRole('textbox', { name: 'Type the word' }).pressSequentially(target);
    await expect(first.getByTestId('beacon-progress')).toHaveText('Windows lit · 1');
    await first.reload();
    await expect(first.getByTestId('beacon-progress')).toHaveText('Windows lit · 1');
    for (let heat = 1; heat < 5; heat++) {
        const player = players[heat % players.length];
        await expect(player.getByText('Heat ' + heat + ' / 5')).toBeVisible();
        await player.getByRole('button', { name: 'Next heat' }).click();
        if (tv) {
            await expect(tv.getByText(/Windows lit|Heat |Type the word/)).toHaveCount(0);
        }
    }
    for (const player of players) {
        await expect(player.getByText('Final standings')).toBeVisible();
        await expect(player.getByText('Every racer’s page confirmed the result.')).toBeVisible();
        await expect(player.getByText('Play again')).toHaveCount(0);
    }
}

/** Back in the evening, each racer gets a point for every other racer who was not ahead. */
export async function returnFromBeacon(players: readonly Page[], totals: Map<Page, number>) {
    for (const player of players) {
        await player.getByRole('link', { name: 'Return to Game Night' }).click();
        await expect(player.getByRole('region', { name: 'Table 4' })).toContainText(
            players.length + ' of 6'
        );
        totals.set(player, (totals.get(player) ?? 0) + players.length - (player === players[0] ? 1 : 2));
    }
}

export async function collectBeaconCourt(host: Page) {
    const replayed = Promise.withResolvers<number>();
    await host.route('**/event/launch/collect', async (route) => {
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        replayed.resolve((await route.fetch()).status());
        await route.fulfill({ response });
    }, { times: 1 });
    await host.getByRole('button', { name: /^Collect Beacon Dash/ }).click();
    expect(await replayed.promise).toBe(200);
    await expect(host.getByText(/^Beacon Dash .* result agreed by the players$/)).toBeVisible();
}

export async function playBeaconCourt(players: readonly Page[], tv: Page, totals: Map<Page, number>) {
    await startBeaconCourt(players);
    await raceBeaconCourt(players, tv);
    await returnFromBeacon(players, totals);
    await collectBeaconCourt(players[0]);
    await expect(tv.getByText('Result agreed')).toHaveCount(1);
    await players[0].getByRole('button', { name: /^Release Beacon Dash/ }).click();
    await expect(tv.getByText('Table 4 · Round 2')).toBeVisible();
}
