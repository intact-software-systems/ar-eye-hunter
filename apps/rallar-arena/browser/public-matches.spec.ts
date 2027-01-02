import {
    expect,
    test,
    type BrowserContext,
    type Locator,
    type Page
} from '@playwright/test';

import { holdNextRead } from './hold-next-read.ts';
import { inviteToTrivia, triviaOrigin } from './private-games.ts';
import { register, signIn } from './register.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: 45000 });

/** Everyone agrees and the host allows Arena TV; `listed` matches are public before that. */
async function publish(page: Page, contexts: readonly BrowserContext[], listed = 0) {
    const { players, screen } = await inviteToTrivia(contexts);
    const [host, guest] = players;
    await host.getByRole('button', { name: 'Start game' }).click();
    await expect(screen.getByText(/Arena audience/)).toHaveCount(0);
    const consentCount = (player: Page, count: number) =>
        player.getByText(count + ' of ' + players.length + ' players agreed');
    for (const [index, player] of players.entries()) {
        await player.getByText(/Arena audience · Private/).click();
        await signIn(player, await register(player.request, triviaOrigin));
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
    await expect(page.getByRole('region', { name: 'Trivia matches' }).getByRole('article')).toHaveCount(listed);
    await host.route('**/publication', (route) => route.abort(), { times: 1 });
    await expect(host.getByText('Checking Arena availability…')).toBeVisible();
    await host.getByLabel('Allow Arena TV').check();
    await host.getByText('Publish', { exact: true }).click();
    return players;
}

test('Trivia needs unanimous consent and separate live audience grants', async ({ browser, page }) => {
    test.setTimeout(420000);
    const contexts = await Promise.all(Array.from({ length: 3 }, () => browser.newContext()));
    try {
        await page.goto('/');
        const list = page.getByRole('region', { name: 'Trivia matches' });
        const watch = list.getByRole('link', { name: 'Watch Trivia' });
        const exhibition = list.getByRole('button', { name: 'Arena TV' });
        await signIn(list, await register(page.request, triviaOrigin));
        const empty = list.getByText('No public matches.');
        await expect(empty).toBeVisible();
        const filter = page.getByLabel('Search games');
        await filter.fill('Hearts');
        await expect(list).toHaveCount(0);
        await filter.clear();
        await expect(empty).toBeVisible();
        const [host, guest] = await publish(page, contexts);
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
            const display = viewer.getByText('Question 1 of 5');
            await expect(display).toHaveCount(0);
            const account = await register(viewer.request, triviaOrigin);
            await signIn(viewer, account);
            await viewer.getByRole('button', { name: action, exact: true }).click();
            await expect(display).toBeVisible();
            await expect(viewer.getByText(account.username, { exact: false })).toHaveCount(0);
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
        await page.context().setOffline(true);
        await expect(dialog.getByRole('link')).toHaveCount(0);
        await page.context().setOffline(false);
        await expect(dialog.getByRole('link')).toBeVisible();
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
        await host.getByText('Next question').click();
        await expect(guest.getByText('Question 2 of 5')).toBeVisible();
    }
    finally {
        await Promise.all(contexts.map((context) => context.close()));
    }
});

async function openExhibition(page: Page) {
    const link = page.getByRole('dialog').getByRole('link');
    await expect(link).toBeFocused();
    await expect(link).toContainText('Trivia');
    const [viewer] = await Promise.all([
        page.context().waitForEvent('page'),
        page.keyboard.press('Enter')
    ]);
    await viewer.waitForLoadState();
    const destination = new URL(viewer.url());
    expect(destination.origin).toBe(triviaOrigin);
    expect([...destination.searchParams.keys()]).toEqual(['exhibition']);
    expect(destination.hash).toBe('');
    expect(await viewer.evaluate(() => !window.opener && !document.referrer)).toBe(true);
    await signIn(viewer, await register(viewer.request, triviaOrigin));
    await viewer.getByRole('button', { name: 'View exhibition' }).click();
    return viewer;
}

async function readExhibition(viewer: Page) {
    const response = await viewer.waitForResponse('**/publications/*/exhibition');
    expect(response.ok()).toBe(true);
    return response.json();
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
    const contexts = await Promise.all(Array.from({ length: 6 }, () => browser.newContext()));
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
        const list = page.getByRole('region', { name: 'Trivia matches' });
        await signIn(list, await register(page.request, triviaOrigin));
        const first = await publish(page, contexts.slice(0, 3));
        await expect(list.getByRole('button', { name: 'Arena TV' })).toHaveCount(1);
        await list.getByRole('button', { name: 'Arena TV' }).press('Enter');
        const dialog = page.getByRole('dialog', { name: 'Arena TV' });
        const link = dialog.getByRole('link');
        await expect(link).toBeFocused();
        const firstHref = (await link.getAttribute('href'))!;
        await page.keyboard.press('Escape');
        const second = await publish(page, contexts.slice(3), 1);
        await expect(list.getByRole('button', { name: 'Arena TV' })).toHaveCount(2);
        await list.getByRole('button', { name: 'Arena TV' }).first().press('Enter');
        await expect(link).toBeFocused();
        await expect(dialog).not.toContainText('Otter');
        for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowLeft', 'ArrowRight']) {
            const shown = (await link.getAttribute('href'))!;
            await page.keyboard.press(key);
            await expect(link).toBeFocused();
            await expect(link).not.toHaveAttribute('href', shown);
        }
        if (await link.getAttribute('href') !== firstHref) {
            await link.press('ArrowRight');
        }
        await expect(link).toHaveAttribute('href', firstHref);
        const table = await openExhibition(page);
        await expect(table.getByText('Question 1 of 5')).toBeVisible();
        await table.close();
        await page.bringToFront();
        await expect(link).toHaveAttribute('href', firstHref);
        await expect(dialog.getByRole('button', { name: /Next/ })).toBeEnabled();
        await link.press('ArrowRight');
        await expect(link).not.toHaveAttribute('href', firstHref);
        const screen = await openExhibition(page);
        await expect(screen.getByText('Question 1 of 5')).toBeVisible();
        await page.bringToFront();
        await expect(dialog.getByRole('button', { name: /Next/ })).toBeEnabled();
        await link.press('ArrowLeft');
        await expect(link).toHaveAttribute('href', firstHref);
        await first[1].getByText('Withdraw consent', { exact: true }).click();
        await expect(link).toHaveCount(0);
        await expect(dialog).toContainText('unavailable');
        await page.keyboard.press('ArrowRight');
        await expect(link).toBeFocused();
        await expect(link).not.toHaveAttribute('href', firstHref);
        await screen.bringToFront();
        await expect(screen.getByText('Question 1 of 5')).toBeVisible();
        await checkTrivia(screen, second);
        await screen.close();
        await page.bringToFront();
        await expect(link).toContainText('Trivia');
        await expect(dialog.getByRole('button', { name: /Next/ })).toBeDisabled();
        await second[1].getByText('Withdraw consent', { exact: true }).click();
        await expect(link).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        expect(unexpected).toEqual([]);
    }
    finally {
        await Promise.all(contexts.map((context) => context.close()));
    }
});
