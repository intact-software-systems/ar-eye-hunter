import { expect, test, type Browser, type Page } from '@playwright/test';
import { playRelicTournament } from '../../../tests/playwright/relic-hunters/tournament-native-play.ts';
import {
    registerHunter,
    registerTournament,
    startTournamentMatch,
    tournamentMatch
} from '../../../tests/playwright/tournament-journey.ts';

async function openArena(page: Page) {
    const { username, password } = await registerHunter(page, 'relic', 5);
    await page.goto('http://127.0.0.1:5384');
    await page.getByRole('button', { name: 'Browse tournaments' }).click();
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in to Relic Hunters' }).click();
    await expect(page.getByText(/No published tournaments/)).toBeVisible({ timeout: 30000 });
}

test('a published Relic bracket is readable without registration and vanishes on withdrawal', async ({ browser, page }) => {
    test.setTimeout(180000);
    const host = await browser.newPage();
    await registerHunter(host, 'relic', 0);
    const title = 'Evening cup';
    await host.getByRole('button', { name: 'New tournament' }).click();
    await host.getByLabel('Tournament title').fill(title);
    await host.getByRole('button', { name: 'Create tournament' }).click();
    await openArena(page);
    const response = page.waitForResponse(async (result) =>
        result.url().includes('/catalog?view=showcase') &&
        result.ok() && (await result.text()).includes(title)
    );
    await host.getByRole('button', { name: 'Publish tournament' }).click();
    const bracket = page.getByRole('article', { name: title });
    await expect(bracket).toContainText('Registration open', { timeout: 30000 });
    await expect(bracket.getByRole('link')).toHaveAttribute(
        'href',
        /^http:\/\/127\.0\.0\.1:5175\/#rallar-tournament\?/
    );
    expect(JSON.stringify((await (await response).json()).entries)).not.toMatch(
        /principal|entrant|session|roomRef|attemptId/i
    );
    await expect(host.getByRole('region', { name: 'Tournaments', exact: true }).locator('ol li')).toHaveCount(0);
    await page.context().setOffline(true);
    await expect(bracket).toHaveCount(0);
    await page.context().setOffline(false);
    await expect(bracket).toBeVisible({ timeout: 30000 });
    await bracket.getByRole('link').click();
    await expect(page.getByRole('article', { name: 'Tournament bracket', exact: true })).toContainText(title);
    await expect(page.getByText('Watching', { exact: true })).toHaveCount(0);
    await host.getByRole('button', { name: 'Unlist tournament' }).click();
    await expect(host.getByText('Unlisted · available through its share link', { exact: true })).toBeVisible();
    await page.goBack();
    await expect(bracket).toHaveCount(0);
    const browse = page.getByRole('button', { name: 'Browse tournaments' });
    if (await browse.isVisible()) {
        await browse.click();
    }
    await expect(page.getByText(/No published tournaments/)).toBeVisible({ timeout: 30000 });
    await expect(bracket).toHaveCount(0);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByLabel('Username')).toBeVisible();
    await host.close();
});

async function publishBracket(browser: Browser, page: Page) {
    await openArena(page);
    // Keep the game controls at desktop width with a smaller WebGL buffer for each local player.
    const competitor = () => browser.newPage({ viewport: { width: 1180, height: 720 }, deviceScaleFactor: 0.35 });
    const players = [
        await competitor(),
        await competitor(),
        await competitor(),
        await competitor()
    ] as const;
    for (const player of players) {
        player.setDefaultNavigationTimeout(60000);
    }
    const title = await registerTournament(players, 'relic');
    for (const player of players) {
        player.setDefaultTimeout(45000);
    }
    const host = players[0];
    const bracket = page.getByRole('article', { name: title });
    await expect(bracket).toHaveCount(0);
    await host.getByRole('button', { name: 'Publish tournament' }).click();
    await expect(bracket).toContainText('active');
    return { bracket, players, host };
}

test('a separate viewer follows the schedule, play and accepted results of both semifinals and final', async ({ browser, page }) => {
    test.setTimeout(900000);
    const { bracket, players, host } = await publishBracket(browser, page);
    for (
        const [slot, winner, opponent] of [['semifinal-1', players[0], players[1]], [
            'semifinal-2',
            players[2],
            players[3]
        ], ['final', players[0], players[2]]] as const
    ) {
        const match = bracket.getByRole('listitem').filter({ hasText: new RegExp('^' + slot + ' ·') });
        await Promise.all([
            startTournamentMatch(host, [winner, opponent], slot),
            expect(match).toContainText('scheduled', { timeout: 30000 })
        ]);
        await expect(match).toContainText('Live');
        await playRelicTournament(winner, opponent);
        await expect(match).toContainText('score', { timeout: 30000 });
        await expect(match).not.toContainText('Live');
    }
    await expect(bracket).toContainText('complete');
    await host.getByRole('button', { name: 'Unlist tournament' }).click();
    await expect(bracket).toHaveCount(0);
    await Promise.all(players.map((player) => player.close()));
});

test('spectator previews stay outside the match until the game admits the viewer', async ({ browser, page }) => {
    test.setTimeout(480000);
    const { bracket, players, host } = await publishBracket(browser, page);
    await startTournamentMatch(host, [host, players[1]], 'semifinal-1');
    const preview = bracket.getByRole('link', { name: 'Preview live bracket in Relic Hunters' });
    await expect(preview).toHaveAttribute('href', /^http:\/\/127\.0\.0\.1:5175\/#rallar-tournament\?/);
    await expect(bracket.getByRole('link', { name: /watch/i })).toHaveCount(0);
    await preview.hover();
    const opened = page.context().waitForEvent('page');
    await preview.click({ modifiers: ['Control'] });
    const viewer = await opened;
    const watch = tournamentMatch(viewer, 'semifinal-1').getByRole('button', { name: 'Watch tournament match' });
    await expect(watch).toBeVisible();
    await expect(viewer.getByText('Watching', { exact: true })).toHaveCount(0);
    await viewer.reload();
    await expect(watch).toBeVisible();
    await expect(viewer.getByText('Watching', { exact: true })).toHaveCount(0);
    await watch.click();
    await expect(viewer.getByLabel('Current turn summary', { exact: true }).getByText('Watching', { exact: true }))
        .toBeVisible();
    await expect(viewer.getByRole('button', { name: /^Submit Plan/ })).toHaveCount(0);
    await host.getByRole('button', { name: 'Cancel tournament', exact: true }).click();
    await host.getByRole('button', { name: 'Confirm cancel tournament', exact: true }).click();
    await expect(viewer.getByRole('alert').filter({ hasText: 'This tournament match was cancelled.' })).toBeVisible();
    await expect(bracket.getByRole('link', { name: /Preview live/ })).toHaveCount(0);
    await viewer.close();
    await Promise.all(players.map((player) => player.close()));
});
