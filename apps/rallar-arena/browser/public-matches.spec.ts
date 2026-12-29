import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';

import { holdNextRead } from './pending-read.ts';
import { invitePlayers } from './private-games.ts';
import { register } from './register.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: 45000 });

async function signIn(area: Locator | Page, credentials: Awaited<ReturnType<typeof register>>) {
    await area.getByLabel('Username', { exact: true }).fill(credentials.username);
    await area.getByLabel('Password', { exact: true }).fill(credentials.password);
    await area.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(area.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

for (const game of ['Hearts', 'Trivia'] as const) {
    test(game + ' needs unanimous consent and separate live audience grants', async ({ browser, page }) => {
        test.setTimeout(420000);
        const hearts = game === 'Hearts';
        const origin = 'http://127.0.0.1:' + (hearts ? '5381' : '5282');
        const contexts = await Promise.all(Array.from({ length: 5 }, () => browser.newContext()));
        try {
            await page.goto('/');
            const list = page.getByRole('region', { name: game + ' matches' });
            const watch = list.getByRole('link', { name: 'Watch ' + game });
            const exhibition = list.getByRole('link', { name: 'Open exhibition' });
            await signIn(list, await register(page.request, origin));
            const empty = list.getByText('No public matches.');
            await expect(empty).toBeVisible();
            const filter = page.getByLabel('Search games');
            await filter.fill(hearts ? 'Trivia' : 'Hearts');
            await expect(list).toHaveCount(0);
            await filter.clear();
            await expect(empty).toBeVisible();
            const { players, screen } = await invitePlayers(contexts, game, origin);
            const [host, guest] = players;
            await host.getByRole('button', { name: hearts ? 'Deal cards' : 'Start game' }).click();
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
            await expect(empty).toBeVisible();
            await host.route('**/publication', (route) => route.abort(), { times: 1 });
            await expect(host.getByText('Checking Arena availability…')).toBeVisible();
            await host.getByLabel('Allow Arena TV').check();
            await host.getByText('Publish', { exact: true }).click();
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
                    : viewer.getByText('Question 1 of 5');
                await expect(display).toHaveCount(0);
                const account = await register(viewer.request, origin);
                await signIn(viewer, account);
                await viewer.getByRole('button', { name: action, exact: true }).click();
                await expect(display).toBeVisible();
                await expect(viewer.getByText(account.username, { exact: false })).toHaveCount(0);
                await expect(viewer.getByRole('group', { name: 'Your hand' })).toHaveCount(0);
                await expect(viewer.getByRole('radio')).toHaveCount(0);
                return { display, viewer };
            }
            const tv = await open(exhibition, 'View exhibition');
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
