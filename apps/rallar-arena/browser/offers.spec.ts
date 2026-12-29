import { expect, test, type Page } from '@playwright/test';
import { isDeepStrictEqual } from 'node:util';

import { becomeFriends } from '../../../tests/playwright/party-play-journey.ts';
import { signInRoomPlayer } from '../../../tests/playwright/room-player-journey.ts';

import { openArena } from './open-arena.ts';
import {
    checkPrivateDiscovery,
    checkSavedGames,
    finishPrivateGames,
    startPrivateGames,
    type PrivateGames
} from './private-games.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: 45000 });

test('a party member withdraws their alias while the independent bracket stays public', async ({ browser, page }) => {
    const integrated = process.env.RALLAR_ARENA_PRIVATE_GAMES === '1';
    test.setTimeout(integrated ? 900000 : 300000);
    const contexts = await Promise.all(Array.from({ length: integrated ? 5 : 2 }, () => browser.newContext()));
    const host = await contexts[0].newPage();
    const member = await contexts[1].newPage();
    let games: PrivateGames | undefined;
    try {
        await signInRoomPlayer(host, 'alice', 'relic');
        await signInRoomPlayer(member, 'bob', 'relic');
        await becomeFriends(host, member);
        await host.getByRole('button', { name: 'Create party', exact: true }).click();
        await host.getByRole('button', { name: 'Invite bob to party' }).click();
        await member.getByRole('button', { name: 'Accept party invitation' }).click();
        await expect(host.getByRole('region', { name: 'Party', exact: true })).toContainText('2 of 2 seats');
        if (integrated) {
            games = await startPrivateGames(contexts);
        }
        const checks: Promise<boolean>[] = [];
        const hiddenParty = { offers: [] };
        const anonymousParty = { offers: [{ label: 'Party', availability: 'full', aliases: [] }] };
        const namedParty = { offers: [{ label: 'Party', availability: 'full', aliases: ['Otter'] }] };
        const approved = [hiddenParty, anonymousParty, namedParty];
        page.on('response', (response) => {
            if (response.url().endsWith('/offers') && response.ok() && response.request().method() === 'GET') {
                checks.push(
                    response.json().then(
                        (body) => approved.some((shape) => isDeepStrictEqual(body, shape)),
                        () => false
                    )
                );
            }
        });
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
        await disclosed;
        const search = offers.getByLabel('Find a player');
        if (games) {
            await checkPrivateDiscovery(page, games);
        }
        for (const hidden of ['alice', 'bob', 'Hearts', 'Trivia', 'Atlas', 'Octopus']) {
            await search.fill(hidden);
            await expect(offers.getByRole('article')).toHaveCount(0);
        }
        await expect(offers).toContainText('No parties found.');
        await search.fill('Otter');
        await expect(offers).toContainText('Otter');
        await expect(offers.getByRole('article')).toHaveCount(1);
        await expect(offers.getByRole('link')).toHaveCount(0);
        await alias.selectOption('');
        await expect(offers).toContainText('No parties found.');
        await search.clear();
        await expect(offers).toContainText(/full/i);
        const anonymous = readNextOffers(page);
        await offers.getByRole('button', { name: 'Refresh parties' }).click();
        expect(isDeepStrictEqual(await anonymous, anonymousParty)).toBe(true);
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
        await expect(bracket).toBeVisible();
        await expect(offers).toContainText('No parties found.');
        const withdrawn = readNextOffers(page);
        await page.reload();
        expect(isDeepStrictEqual(await withdrawn, hiddenParty)).toBe(true);
        await expect(bracket).toBeVisible();
        await expect(offers).toContainText('No parties found.');
        await expect(offers).not.toContainText(/alice|bob|full|Otter/i);
        expect(checks.length).toBeGreaterThan(0);
        expect((await Promise.all(checks)).every(Boolean)).toBe(true);
        if (games) {
            await Promise.all([host.close(), member.close()]);
            await checkSavedGames(page, games);
            await finishPrivateGames(games);
        }
    }
    finally {
        await Promise.all(contexts.map((context) => context.close()));
    }
});

async function readNextOffers(page: Page) {
    const response = await page.waitForResponse((response) =>
        response.url().endsWith('/offers') && response.request().method() === 'GET'
    );
    expect(response.ok()).toBe(true);
    return response.json();
}
