import { expect, type BrowserContext, type Page } from '@playwright/test';

export const triviaOrigin = 'http://127.0.0.1:5282';

interface PrivateTrivia {
    readonly players: readonly Page[];
    readonly screen: Page;
}

export async function startPrivateTrivia(contexts: readonly BrowserContext[]): Promise<PrivateTrivia> {
    const trivia = await inviteToTrivia(contexts);
    await expect(trivia.screen.getByText('Players (2)')).toBeVisible();
    await expect(trivia.screen.getByText('Atlas', { exact: true })).toBeVisible();
    await trivia.players[0].getByText('Start game').click();
    await answerQuestion(trivia, 1);
    return trivia;
}

/** Two players and an invited screen, each in a context of its own. */
export async function inviteToTrivia(
    [hostContext, guestContext, screenContext]: readonly BrowserContext[]
): Promise<PrivateTrivia> {
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    await host.goto(triviaOrigin);
    await host.getByRole('button', { name: 'Host Trivia' }).click();
    await host.getByText('Invite players').click();
    await openInvitation(guest, await host.getByLabel('Private link').inputValue());
    await guest.getByRole('button', { name: 'Join game' }).click();
    await expect(guest.getByText('Any player here can start.')).toBeVisible();
    expect(new URL(guest.url()).hash === '').toBe(true);
    await host.getByText('Invite one watcher').click();
    const screen = await screenContext.newPage();
    await openInvitation(screen, await host.getByLabel('Watch link').inputValue());
    await screen.getByRole('button', { name: 'Watch', exact: true }).click();
    return { players: [host, guest], screen };
}

async function openInvitation(page: Page, invitation: string) {
    // Keep bearer fragments out of navigation errors and Playwright action names.
    await page.evaluate((link) => location.replace(link), invitation);
    await page.waitForURL(new URL(invitation).origin + '/**');
}

export async function checkPrivateDiscovery(page: Page, { players }: PrivateTrivia) {
    const search = page.getByLabel('Search games');
    const discover = page.getByRole('region', { name: 'Games', exact: true });
    await search.fill('Trivia');
    const result = discover.getByRole('article');
    await expect(result).toHaveCount(1);
    await expect(result.getByRole('heading')).toHaveText('Trivia');
    await expect(result.getByRole('link')).toHaveCount(0);
    for (const hidden of ['Atlas', 'Octopus', 'Otter']) {
        await search.fill(hidden);
        await expect(discover.getByRole('article')).toHaveCount(0);
    }
    await search.clear();
    const html = await page.content();
    expect(/Atlas|Octopus|Open seats:|#.*(?:watch|join)=/.test(html)).toBe(false);
    const room = new URL(players[0].url()).searchParams.get('game');
    expect(Boolean(room && !html.includes(room))).toBe(true);
}

export async function checkSavedTrivia(page: Page, { players: [, player] }: PrivateTrivia) {
    const outsider = await page.context().newPage();
    const [view] = await Promise.all([readMoveList(player), player.reload()]);
    const denied = await outsider.request.get(view.url());
    expect(denied.status()).toBe(401);
    expect((await denied.text()).includes('"moves"')).toBe(false);
    await outsider.goto(triviaOrigin);
    const [otherRoom] = await Promise.all([
        readMoveList(outsider),
        outsider.getByRole('button', { name: 'Host Trivia' }).click()
    ]);
    const { authorization, 'x-client-id': clientId } = await otherRoom.request().allHeaders();
    expect(Boolean(authorization && clientId)).toBe(true);
    const forbidden = await outsider.evaluate(async ({ path, authorization, clientId }) => {
        const response = await fetch(path, {
            mode: 'same-origin',
            redirect: 'error',
            headers: { authorization, 'x-client-id': clientId }
        });
        return { status: response.status, moves: (await response.text()).includes('"moves"') };
    }, { path: new URL(view.url()).pathname, authorization, clientId });
    expect(forbidden).toEqual({ status: 403, moves: false });
    await outsider.goto(player.url());
    await expect(outsider.getByRole('alert')).toContainText('Could not enter');
    await outsider.reload();
    await expect(outsider.getByRole('alert')).toContainText('Could not enter');
    await expect(outsider.getByText(/Watching|Players \(|Question 1/)).toHaveCount(0);
    await outsider.close();
}

async function readMoveList(player: Page) {
    return player.waitForResponse(
        (response) =>
            response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/move-list') &&
            response.ok(),
        { timeout: 45000 }
    );
}

export async function finishPrivateTrivia(trivia: PrivateTrivia) {
    const [host, guest] = trivia.players;
    for (let position = 2; position <= 5; position++) {
        await host.getByText('Next question').click();
        await answerQuestion(trivia, position);
    }
    await expect(guest.getByText('Play again')).toBeVisible();
}

async function answerQuestion(trivia: PrivateTrivia, position: number) {
    await expect(trivia.screen.getByText('Question ' + position + ' of 5')).toBeVisible();
    await expect(trivia.screen.getByRole('radio')).toHaveCount(0);
    const [host, guest] = trivia.players;
    await confirmFirstAnswer(host);
    await expect(host.getByText(/^Answer received/)).toBeVisible();
    await confirmFirstAnswer(guest);
    for (const page of [host, guest, trivia.screen]) {
        await expect(page.getByText('Standings', { exact: true })).toBeVisible();
    }
}

async function confirmFirstAnswer(player: Page) {
    await player.getByRole('radio').first().click();
    await player.getByText('Confirm answer').click();
}
