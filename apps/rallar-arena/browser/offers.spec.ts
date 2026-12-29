import { expect, test } from '@playwright/test';
import { becomeFriends } from '../../../tests/playwright/party-play-journey.ts';
import { signInRoomPlayer } from '../../../tests/playwright/room-player-journey.ts';
import { openArena } from './open-arena.ts';

test('a party member withdraws their alias while the independent bracket stays public', async ({ browser, page }) => {
    test.setTimeout(300000);
    const host = await browser.newPage();
    const member = await browser.newPage();
    await signInRoomPlayer(host, 'alice', 'relic');
    await signInRoomPlayer(member, 'bob', 'relic');
    await becomeFriends(host, member);
    await host.getByRole('button', { name: 'Create party', exact: true }).click();
    await host.getByRole('button', { name: 'Invite bob to party' }).click();
    await member.getByRole('button', { name: 'Accept party invitation' }).click();
    await expect(host.getByRole('region', { name: 'Party', exact: true })).toContainText('2 of 2 seats');
    await openArena(page);
    const offers = page.getByRole('region', { name: 'Party offers' });
    await expect(offers).toContainText('No parties found.');
    await expect(offers).not.toContainText(/alice|bob|full/i);
    const title = 'Evening cup';
    await host.getByRole('button', { name: 'New tournament' }).click();
    await host.getByLabel('Tournament title').fill(title);
    await host.getByRole('button', { name: 'Create tournament' }).click();
    await host.getByRole('button', { name: 'Publish tournament' }).click();
    const bracket = page.getByRole('article', { name: title });
    await expect(bracket).toBeVisible();
    await host.getByRole('button', { name: 'Publish party' }).click();
    await expect(offers).toContainText(/full/i);
    const alias = member.getByLabel('Show me in Discover');
    const disclosed = page.waitForResponse(async (response) =>
        response.url().endsWith('/offers') && response.ok() && (await response.text()).includes('Otter')
    );
    await alias.selectOption('Otter');
    expect(await (await disclosed).json()).toEqual({
        offers: [{ label: 'Party', availability: 'full', aliases: ['Otter'] }]
    });
    const search = offers.getByLabel('Find a player');
    await search.fill('alice');
    await expect(offers).toContainText('No parties found.');
    await search.fill('Otter');
    await expect(offers).toContainText('Otter');
    await expect(offers.getByRole('link')).toHaveCount(0);
    await alias.selectOption('');
    await expect(offers).toContainText('No parties found.');
    await search.clear();
    await expect(offers).toContainText(/full/i);
    // Keep the previous public response in flight while the leader revokes the offer.
    const held = Promise.withResolvers<void>();
    const delivered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await page.route('**/offers', async (route) => {
        const response = await route.fetch();
        held.resolve();
        await release.promise;
        await route.fulfill({ response });
        delivered.resolve();
    }, { times: 1 });
    await offers.getByRole('button', { name: 'Refresh parties' }).click();
    await held.promise;
    try {
        await host.getByRole('button', { name: 'Hide party' }).click();
        await expect(offers).toContainText('No parties found.');
    }
    finally {
        release.resolve();
    }
    await delivered.promise;
    await page.evaluate(() =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    );
    await expect(offers).toContainText('No parties found.');
    await expect(bracket).toBeVisible();
    await bracket.getByRole('link').click();
    await expect(page.getByRole('article', { name: 'Tournament bracket', exact: true })).toContainText(title);
    await page.goBack();
    await page.reload();
    await expect(bracket).toBeVisible();
    await expect(offers).toContainText('No parties found.');
    await expect(offers).not.toContainText(/alice|bob|full|Otter/i);
    await Promise.all([host.close(), member.close()]);
});
