import {
    expect,
    test,
    type BrowserContext,
    type Locator,
    type Page
} from '@playwright/test';

import { playTrick, selectPass } from '../../rallar-cards/browser/hand.ts';

import { holdNextRead } from './hold-next-read.ts';
import { invitePlayers, origins, type ArenaMatch } from './private-games.ts';
import { register, signIn } from './register.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: 45000 });

async function publish(page: Page, contexts: readonly BrowserContext[], match: ArenaMatch) {
    const { game } = match;
    const origin = origins[game];
    const hearts = game === 'Hearts';
    const { players, screen } = await invitePlayers(contexts, match);
    const [host, guest] = players;
    if (game === 'Beacon Dash') {
        for (const player of players) {
            await player.getByRole('button', { name: 'Keyboard ready' }).click();
        }
        await host.getByRole('button', { name: 'Start race' }).click();
        await expect(screen.getByText('Watching', { exact: true })).toBeVisible();
    }
    else {
        await host.getByRole('button', { name: hearts ? 'Deal cards' : 'Start game' }).click();
    }
    await expect(screen.getByText(/Arena audience/)).toHaveCount(0);
    const consentCount = (player: Page, count: number) =>
        player.getByText(count + ' of ' + players.length + ' players agreed');
    for (const [index, player] of players.entries()) {
        await player.getByText(/Arena audience · Private/).click();
        await signIn(player, await register(player.request, origin));
        await expect(consentCount(player, index)).toBeVisible();
        if (player === guest) {
            await player.getByLabel('Show me in Discover').check();
            await player.getByLabel('Public alias').selectOption({ label: 'Otter' });
        }
        await player.getByText('Allow publication', { exact: true }).click();
        await expect(consentCount(host, index + 1)).toBeVisible();
        if (index + 1 < players.length) {
            await expect(host.getByText('Publish', { exact: true })).toHaveCount(0);
        }
    }
    await expect(page.getByRole('region', { name: game + ' matches' }).getByText('No public matches.')).toBeVisible();
    await host.route('**/publication', (route) => route.abort(), { times: 1 });
    await expect(host.getByText('Checking Arena availability…')).toBeVisible();
    await host.getByLabel('Allow Arena TV').check();
    await host.getByText('Publish', { exact: true }).click();
    return players;
}

for (
    const match of [
        { game: 'Hearts' },
        { game: 'Trivia' },
        { game: 'Beacon Dash', course: 'en', label: 'English' },
        { game: 'Beacon Dash', course: 'nb', label: 'Norsk bokmål' },
        { game: 'Beacon Dash', course: 'ja-romaji', label: '日本語 · Rōmaji' },
        { game: 'Beacon Dash', course: 'ja-kana', label: '日本語 · かな' }
    ] as const
) {
    const { game } = match;
    const name = match.game === 'Beacon Dash' ? game + ' · ' + match.label : game;
    test(name + ' needs unanimous consent and separate live audience grants', async ({ browser, page }) => {
        test.setTimeout(420000);
        const hearts = game === 'Hearts';
        const origin = origins[game];
        const contexts = await Promise.all(Array.from({ length: 5 }, () => browser.newContext()));
        try {
            await page.goto('/');
            const list = page.getByRole('region', { name: game + ' matches' });
            const watch = list.getByRole('link', { name: 'Watch ' + game });
            const exhibition = list.getByRole('button', { name: 'Arena TV' });
            await signIn(list, await register(page.request, origin));
            const empty = list.getByText('No public matches.');
            await expect(empty).toBeVisible();
            const filter = page.getByLabel('Search games');
            await filter.fill(hearts ? 'Trivia' : 'Hearts');
            await expect(list).toHaveCount(0);
            await filter.clear();
            await expect(empty).toBeVisible();
            const [host, guest] = await publish(page, contexts, match);
            await expect(list.getByText('Watch unavailable')).toBeVisible();
            await expect(watch).toHaveCount(0);
            const search = list.getByLabel('Find a public alias');
            await search.fill('Fox');
            await expect(list.getByText('No matching aliases.')).toBeVisible();
            await search.fill('Ott');
            await expect(list.getByText('Otter')).toBeVisible();
            await search.clear();
            async function open(link: Locator, action: string) {
                const context = await browser.newContext();
                contexts.push(context);
                const viewer = await context.newPage();
                await viewer.goto(await link.evaluate((a: HTMLAnchorElement) => a.href));
                const display = hearts
                    ? viewer.getByLabel('Hand and total scores')
                    : game === 'Beacon Dash'
                    ? viewer.getByText(/Windows lit/)
                    : viewer.getByText('Question 1 of 5');
                if (game === 'Beacon Dash') {
                    expect(new URL(viewer.url()).pathname).toBe('/beacon-dash');
                    await expect(viewer.getByTestId('beacon-target')).toHaveCount(0);
                }
                await expect(display).toHaveCount(0);
                const account = await register(viewer.request, origin);
                await signIn(viewer, account);
                await viewer.getByRole('button', { name: action, exact: true }).click();
                await expect(display).toBeVisible();
                if (game === 'Beacon Dash') {
                    await expect(viewer.getByRole('heading', { name, exact: true })).toBeVisible();
                    await expect(viewer.getByTestId('beacon-target')).toHaveCount(0);
                }
                await expect(viewer.getByText(account.username, { exact: false })).toHaveCount(0);
                await expect(viewer.getByRole('group', { name: 'Your hand' })).toHaveCount(0);
                await expect(viewer.getByRole('radio')).toHaveCount(0);
                return { display, viewer };
            }
            await exhibition.click();
            const dialog = page.getByRole('dialog', { name: 'Arena TV' });
            const tv = await open(dialog.getByRole('link'), 'View exhibition');
            await expect(dialog.getByText(/replay/i)).toHaveCount(0);
            await expect(list.getByText(/replay/i)).toHaveCount(0);
            const playback = Promise.withResolvers<number>();
            await tv.viewer.route('**/publications/*/exhibition', async (route) => {
                const url = new URL(route.request().url());
                url.pathname = url.pathname.replace(/exhibition$/, 'replay');
                const response = await route.fetch({ url: url.href, maxRedirects: 0 });
                playback.resolve(response.status());
                await route.continue();
            }, { times: 1 });
            expect(await playback.promise).toBe(404);
            await page.bringToFront();
            if (match.game === 'Beacon Dash' && match.course === 'en') {
                await page.context().setOffline(true);
                await expect(dialog.getByRole('link')).toHaveCount(0);
                await page.context().setOffline(false);
                await expect(dialog.getByRole('link')).toBeVisible();
            }
            await page.keyboard.press('Escape');
            await expect(exhibition).toBeFocused();
            const update = host.getByText('Update publication', { exact: true });
            await expect(host.getByText('Confirmed · Public · Watch off · Arena TV on')).toBeVisible();
            await host.getByLabel('Allow Watch').check();
            await update.click();
            await expect(watch).toBeVisible();
            await expect(host.getByText(/Confirmed · Public · Watch on/)).toBeVisible();
            const spectator = await open(watch, 'Watch');
            const pending = await holdNextRead(tv.viewer, '**/publications/*/exhibition');
            await pending.held;
            try {
                await tv.viewer.context().setOffline(true);
                await expect(tv.display).toHaveCount(0);
                await host.getByLabel('Allow Arena TV').uncheck();
                await update.click();
                await expect(guest.getByText('Confirmed · Public · Watch on · Arena TV off')).toBeVisible();
                await expect(exhibition).toHaveCount(0);
            }
            finally {
                pending.release();
            }
            await pending.delivered;
            await expect(tv.display).toHaveCount(0);
            const [denial] = await Promise.all([
                tv.viewer.waitForResponse('**/publications/*/exhibition'),
                tv.viewer.context().setOffline(false)
            ]);
            expect(denial.status()).toBe(403);
            await expect(tv.display).toHaveCount(0);
            await expect(spectator.display).toBeVisible();
            await guest.getByText('Remove alias', { exact: true }).click();
            await expect(guest.getByText(/You agreed to publication anonymously/)).toBeVisible();
            await expect(list.getByText('Otter')).toHaveCount(0);
            await expect(watch).toBeVisible();
            await guest.getByText('Withdraw consent', { exact: true }).click();
            await expect(empty).toBeVisible();
            await expect(spectator.display).toHaveCount(0);
            await expect(host.getByText(/Arena audience · Private/)).toBeVisible();
            if (hearts) {
                await expect(host.getByRole('group', { name: 'Your hand' }).getByRole('button')).toHaveCount(13);
            }
            else if (game === 'Beacon Dash') {
                await host.getByText('Next heat').click();
                await expect(guest.getByText('Heat 2 / 5')).toBeVisible();
            }
            else {
                await host.getByText('Next question').click();
                await expect(guest.getByText('Question 2 of 5')).toBeVisible();
            }
        }
        finally {
            await Promise.all(contexts.map((context) => context.close()));
        }
    });
}

async function openExhibition(page: Page, game: keyof typeof origins) {
    const link = page.getByRole('dialog').getByRole('link');
    await expect(link).toBeFocused();
    await expect(link).toContainText(game);
    const [viewer] = await Promise.all([
        page.context().waitForEvent('page'),
        page.keyboard.press('Enter')
    ]);
    await viewer.waitForLoadState();
    const destination = new URL(viewer.url());
    expect(destination.origin).toBe(origins[game]);
    expect([...destination.searchParams.keys()]).toEqual(['exhibition']);
    expect(destination.hash).toBe('');
    expect(await viewer.evaluate(() => !window.opener && !document.referrer)).toBe(true);
    await signIn(viewer, await register(viewer.request, origins[game]));
    await viewer.getByRole('button', { name: 'View exhibition' }).click();
    return viewer;
}

async function readExhibition(viewer: Page) {
    const response = await viewer.waitForResponse('**/publications/*/exhibition');
    expect(response.ok()).toBe(true);
    return response.json();
}

async function checkHearts(viewer: Page, players: readonly Page[]) {
    await Promise.all(players.map(selectPass));
    await Promise.all(players.map((player) => player.getByRole('button', { name: 'Confirm pass' }).click()));
    await expect(players[0].getByText(/^(North|East|South|West) to play$/)).toBeVisible();
    const zeros = [0, 0, 0, 0];
    expect(await readExhibition(viewer)).toEqual({ view: { trick: [], penalties: zeros, scores: zeros } });
    await playTrick(players);
    await expect(viewer.getByRole('group', { name: 'Last trick' })).toBeVisible();
    const move = { seat: expect.any(Number), card: expect.stringMatching(/^[♣♦♥♠](10|[2-9JQKA])$/) };
    expect(await readExhibition(viewer)).toEqual({
        view: { trick: [{ ...move, card: '♣2' }, move, move, move], penalties: zeros, scores: zeros }
    });
}

async function reconnect(viewer: Page) {
    await viewer.context().setOffline(true);
    await expect(viewer.getByText(/Question \d of 5/)).toHaveCount(0);
    const [result] = await Promise.all([readExhibition(viewer), viewer.context().setOffline(false)]);
    return result;
}

async function checkTrivia(viewer: Page, players: readonly Page[]) {
    const question = {
        prompt: 'On which planet could you celebrate a birthday every 88 Earth days?',
        choices: { A: 'Venus', B: 'Mars', C: 'Mercury', D: 'Saturn' }
    };
    await players[0].getByText('Next question').click();
    await expect(viewer.getByText('Question 2 of 5')).toBeVisible();
    await players[1].getByRole('radio').first().click();
    await players[1].getByText('Confirm answer').click();
    await expect(players[1].getByText(/Answer received/)).toBeVisible();
    expect(await reconnect(viewer)).toEqual({ view: { position: 2, question, reveal: null } });
    const solution = viewer.getByRole('heading', { name: 'Correct answer · C Mercury' });
    await expect(solution).toHaveCount(0);
    await expect(solution).toBeVisible({ timeout: 45000 });
    const reveal = {
        correct: 'C',
        explanation:
            'Mercury circles the Sun in about 88 Earth days, the shortest year of any planet in our solar system.'
    };
    expect(await reconnect(viewer)).toEqual({ view: { position: 2, question, reveal } });
    await expect(solution).toBeVisible();
}

test('Arena TV rotates approved links without fetching gameplay and survives independent withdrawal', async ({ browser, page }) => {
    test.setTimeout(420000);
    const contexts = await Promise.all(Array.from({ length: 5 }, () => browser.newContext()));
    try {
        const unexpected: string[] = [];
        page.on('request', (request) => {
            const path = new URL(request.url()).pathname;
            if (path.includes('/api/games/') && !path.endsWith('/publications')) {
                unexpected.push(request.method());
            }
        });
        page.on('websocket', () => unexpected.push('socket'));
        await page.goto('/');
        const hearts = page.getByRole('region', { name: 'Hearts matches' });
        const trivia = page.getByRole('region', { name: 'Trivia matches' });
        await signIn(hearts, await register(page.request, origins.Hearts));
        await signIn(trivia, await register(page.request, origins.Trivia));
        const cards = await publish(page, contexts, { game: 'Hearts' });
        const quiz = await publish(page, contexts, { game: 'Trivia' });
        await expect(trivia.getByRole('button', { name: 'Arena TV' })).toBeVisible();
        await hearts.getByRole('button', { name: 'Arena TV' }).press('Enter');
        const dialog = page.getByRole('dialog', { name: 'Arena TV' });
        const link = dialog.getByRole('link');
        await expect(link).toBeFocused();
        await expect(dialog).not.toContainText('Otter');
        for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowLeft', 'ArrowRight']) {
            await page.keyboard.press(key);
            await expect(link).toBeFocused();
        }
        const table = await openExhibition(page, 'Hearts');
        await checkHearts(table, cards);
        await table.close();
        await page.bringToFront();
        await expect(link).toContainText('Hearts');
        await expect(dialog.getByRole('button', { name: /Next/ })).toBeEnabled();
        await link.press('ArrowRight');
        await expect(link).toContainText('Trivia');
        const screen = await openExhibition(page, 'Trivia');
        await expect(screen.getByText('Question 1 of 5')).toBeVisible();
        await page.bringToFront();
        await expect(dialog.getByRole('button', { name: /Next/ })).toBeEnabled();
        await link.press('ArrowLeft');
        await expect(link).toContainText('Hearts');
        await cards[1].getByText('Withdraw consent', { exact: true }).click();
        await expect(link).toHaveCount(0);
        await expect(dialog).toContainText('unavailable');
        await page.keyboard.press('ArrowRight');
        await expect(link).toBeFocused();
        await expect(link).toContainText('Trivia');
        await screen.bringToFront();
        await expect(screen.getByText('Question 1 of 5')).toBeVisible();
        await checkTrivia(screen, quiz);
        await screen.close();
        await page.bringToFront();
        await expect(link).toContainText('Trivia');
        await expect(dialog.getByRole('button', { name: /Next/ })).toBeDisabled();
        await quiz[1].getByText('Withdraw consent', { exact: true }).click();
        await expect(link).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        expect(unexpected).toEqual([]);
    }
    finally {
        await Promise.all(contexts.map((context) => context.close()));
    }
});
