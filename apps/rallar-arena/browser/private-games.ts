import { expect, type BrowserContext, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

interface CardsFixtures {
    finishUninterruptedHand(players: readonly Page[], mode: 'standalone'): Promise<void>;
    dealAndCheck(players: readonly Page[]): Promise<void>;
    selectPass(player: Page): Promise<void>;
    playTrick(players: readonly Page[]): Promise<void>;
}

interface PrivateGame {
    readonly players: readonly Page[];
    readonly screen: Page;
}

export interface PrivateGames {
    readonly hearts: PrivateGame;
    readonly trivia: PrivateGame;
    readonly fixtures: CardsFixtures;
}

export async function readCardsFixtures(): Promise<CardsFixtures> {
    // Standalone Arena has descriptions only. Load the Cards test deal only on an integrated checkout.
    const cards = fileURLToPath(new URL('../../rallar-cards/', import.meta.url));
    return {
        ...await import(cards + 'browser/recovery.ts'),
        ...await import(cards + 'browser/hand.ts')
    };
}

export async function startPrivateGames(contexts: readonly BrowserContext[]): Promise<PrivateGames> {
    const fixtures = await readCardsFixtures();
    const hearts = await invitePlayers(contexts, 'Hearts', 'http://127.0.0.1:5381');
    await fixtures.dealAndCheck(hearts.players);
    await expect(hearts.screen.getByText(/Watching/)).toBeVisible();
    await expect(hearts.screen.getByRole('group', { name: 'Your hand' })).toHaveCount(0);
    const trivia = await invitePlayers(contexts, 'Trivia', 'http://127.0.0.1:5282');
    await expect(trivia.screen.getByText('Players (2)')).toBeVisible();
    await expect(trivia.screen.getByText('Atlas', { exact: true })).toBeVisible();
    await trivia.players[0].getByText('Start game').click();
    await answerQuestion(trivia, 1);
    return { hearts, trivia, fixtures };
}

export async function invitePlayers(
    contexts: readonly BrowserContext[],
    game: 'Hearts' | 'Trivia',
    origin: string
): Promise<PrivateGame> {
    const guests = contexts.slice(0, game === 'Hearts' ? 4 : 2);
    const players = await Promise.all(guests.map((context) => context.newPage()));
    const host = players[0];
    await host.goto(origin);
    await host.getByRole('button', { name: 'Host ' + game }).click();
    await host.getByText('Invite players').click();
    const invitation = await host.getByLabel('Private link').inputValue();
    for (const player of players.slice(1)) {
        await openInvitation(player, invitation);
        await player.getByRole('button', { name: 'Join game' }).click();
        await expect(player.getByText(/players connected|Waiting for the host/)).toBeVisible();
        expect(new URL(player.url()).hash === '').toBe(true);
    }
    await host.getByText('Invite one watcher').click();
    const screen = await contexts[4].newPage();
    await openInvitation(screen, await host.getByLabel('Watch link').inputValue());
    await screen.getByRole('button', { name: 'Watch', exact: true }).click();
    return { players, screen };
}

async function openInvitation(page: Page, invitation: string) {
    // Keep bearer fragments out of navigation errors and Playwright action names.
    await page.evaluate((link) => location.replace(link), invitation);
    await page.waitForURL(new URL(invitation).origin + '/**');
}

export async function checkPrivateDiscovery(page: Page, games: PrivateGames) {
    const search = page.getByLabel('Search games');
    const discover = page.getByRole('region', { name: 'Discover games' });
    for (const name of ['Hearts', 'Trivia']) {
        await search.fill(name);
        const result = discover.getByRole('article');
        await expect(result).toHaveCount(1);
        await expect(result.getByRole('heading')).toHaveText(name);
        await expect(result.getByRole('link')).toHaveCount(0);
    }
    for (const hidden of ['Atlas', 'Octopus', 'Otter']) {
        await search.fill(hidden);
        await expect(discover.getByRole('article')).toHaveCount(0);
    }
    await search.clear();
    const html = await page.content();
    expect(/Atlas|Octopus|Your hand|Open seats:|#.*(?:watch|join)=/.test(html)).toBe(false);
    for (const game of [games.hearts, games.trivia]) {
        const room = new URL(game.players[0].url()).searchParams.get('game');
        expect(Boolean(room && !html.includes(room))).toBe(true);
    }
}

export async function checkSavedGames(page: Page, games: PrivateGames) {
    const outsider = await page.context().newPage();
    for (const game of [games.hearts, games.trivia]) {
        const player = game.players[1];
        const view = await readGameView(player);
        const denied = await outsider.request.get(view.url());
        expect(denied.status()).toBe(401);
        expect((await denied.text()).includes('"view"')).toBe(false);
        await outsider.goto(new URL(player.url()).origin);
        await outsider.getByRole('button', { name: game === games.hearts ? 'Host Hearts' : 'Host Trivia' }).click();
        const otherRoom = await readGameView(outsider);
        const target = new URL(view.url());
        expect(target.origin).toBe(new URL(otherRoom.url()).origin);
        expect(target.origin).toBe(new URL(outsider.url()).origin);
        const { authorization, 'x-client-id': clientId } = await otherRoom.request().allHeaders();
        expect(Boolean(authorization && clientId)).toBe(true);
        const forbidden = await outsider.evaluate(async ({ path, authorization, clientId }) => {
            const response = await fetch(path, {
                mode: 'same-origin',
                redirect: 'error',
                headers: { authorization, 'x-client-id': clientId }
            });
            return { status: response.status, view: (await response.text()).includes('"view"') };
        }, { path: target.pathname, authorization, clientId });
        expect(forbidden).toEqual({ status: 403, view: false });
        await outsider.goto(player.url());
        await expect(outsider.getByRole('alert')).toContainText('Could not enter');
        await outsider.reload();
        await expect(outsider.getByRole('alert')).toContainText('Could not enter');
        await expect(outsider.getByText(/Watching|Players \(|Your hand|Question 1/)).toHaveCount(0);
    }
    await outsider.close();
}

async function readGameView(player: Page) {
    return player.waitForResponse(
        (response) => response.request().method() === 'GET' && response.url().includes('/api/games/') && response.ok(),
        { timeout: 45000 }
    );
}

export async function finishPrivateGames(games: PrivateGames) {
    const { fixtures, hearts, trivia } = games;
    const host = trivia.players[0];
    for (let position = 2; position <= 5; position++) {
        await host.getByText('Next question').click();
        await answerQuestion(trivia, position);
    }
    await expect(trivia.players[1].getByText('Play again')).toBeVisible();
    await Promise.all([...trivia.players, trivia.screen].map((page) => page.close()));

    await Promise.all(hearts.players.map(fixtures.selectPass));
    await Promise.all(hearts.players.map((player) => player.getByRole('button', { name: 'Confirm pass' }).click()));
    await fixtures.playTrick(hearts.players);
    await fixtures.finishUninterruptedHand(hearts.players, 'standalone');
    await expect(hearts.screen.getByText(/South wins/)).toBeVisible();
}

async function answerQuestion(trivia: PrivateGame, position: number) {
    await expect(trivia.screen.getByText('Question ' + position + ' of 5')).toBeVisible();
    await expect(trivia.screen.getByRole('radio')).toHaveCount(0);
    await Promise.all(trivia.players.map(async (player) => {
        await player.getByRole('radio').first().click();
        await player.getByText('Confirm answer').click();
        await expect(player.getByRole('status')).toContainText('Answer received');
    }));
    await expect(trivia.players[0].getByText('Standings', { exact: true })).toBeVisible();
}
