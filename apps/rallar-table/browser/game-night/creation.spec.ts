import { expect, test } from '@playwright/test';

import { hostParty } from './gathering/households.ts';
import {
    copyInvitation,
    createGameNight,
    hostGameNight,
    openInvitation
} from './guest-lobby.ts';

// A page that a service worker controls can send a request past page.route, and these tests cut requests off.
test.use({ trace: 'off', video: 'off', screenshot: 'off', serviceWorkers: 'block' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('a lost creation response keeps the original host, game and tables visible before retrying changed choices', async ({ page, browser }) => {
    const creation = '**/guest-events/requests/*';
    const first = page.waitForRequest(creation);
    let attempts = 0;
    await page.route(creation, async (route) => {
        attempts++;
        if (attempts > 1) {
            return route.continue();
        }
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        await route.abort();
    });
    await createGameNight(page, 'mixed', 'battleship');
    const original = await first;
    const pending = page.getByRole('alert');
    await expect(pending).toContainText(/Battleship.*Alex.*two tables with a computer at Table 2/i);
    await expect(pending).toContainText(/private/i);

    await page.reload();
    await page.getByRole('button', { name: 'Host Game Night' }).click();
    await page.getByLabel('Display name').fill('Bea');
    await expect(page.getByRole('checkbox', { name: 'Two tables' })).not.toBeChecked();
    await page.getByRole('button', { name: /^Create/ }).click();
    await expect(pending).toContainText(/Battleship.*Alex.*two tables with a computer at Table 2/i);
    expect(attempts).toBe(1);
    const replay = page.waitForRequest(creation);
    await page.getByRole('button', { name: /Retry/ }).click();
    const retried = await replay;
    expect(retried.url() === original.url() && retried.postData() === original.postData()).toBe(true);
    await expect(page.getByText(/Table 2.*Battleship.*Computer/)).toBeVisible();

    const visitor = await browser.newPage();
    await openInvitation(visitor, await copyInvitation(page));
    await expect(visitor.getByText(/Battleship evening started by Alex/)).toBeVisible();
    await visitor.close();
});

test('private hosting warns about a pending matched invitation and allows discard after losing party access', async ({ page, browser }) => {
    test.skip(
        process.env.TABLE_MATCHMAKING === 'false' || process.env.TABLE_PARTIES === 'false',
        'Requires party matching'
    );
    const other = await browser.newPage();
    try {
        await Promise.all([
            hostParty(page, 'Blue house', '192.0.2.11'),
            hostParty(other, 'Red house', '192.0.2.12')
        ]);
        await page.getByRole('button', { name: 'Find another party' }).click();
        await expect(page.getByText(/Searching for another party/)).toBeVisible();
        await other.getByRole('button', { name: 'Find another party' }).click();
        await page.getByRole('button', { name: 'Host matched Game Night' }).click();
        await page.getByLabel('Display name').fill('Alex');
        const creation = '**/guest-events/requests/*';
        const original = page.waitForRequest(creation);
        await page.route(creation, (route) => route.abort(), { times: 1 });
        await page.getByRole('button', { name: 'Create', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
        await page.getByRole('button', { name: 'Back to library' }).click();
        await expect(page.getByRole('button', { name: 'Host Game Night' })).toBeVisible();

        await page.evaluate(async ({ store, proof, source }) => {
            const { browserCredentialStore } = await import(store);
            const { guestRoomProofKey } = await import(proof);
            await browserCredentialStore.remove(guestRoomProofKey(source, location.origin) + '.event-access');
        }, {
            store: '/@id/@shared-web/browser/auth/browser-credential-store.ts',
            proof: '/@id/@shared-web/browser/rooms/entry/guest-room-requests.ts',
            source: (await original).postDataJSON().match.source
        });
        const attempts: boolean[] = [];
        page.on('request', (request) => {
            if (request.url().includes('/guest-events/requests/')) {
                attempts.push(Boolean(request.postDataJSON().match));
            }
        });
        await hostGameNight(page, 2);
        const alert = page.getByRole('alert');
        await expect(alert).toContainText(/retry.*invite.*matched party/i);
        await page.getByRole('button', { name: 'Retry' }).click();
        await expect(alert).toContainText(/could not connect/i);
        const discard = page.getByRole('button', { name: 'Discard saved request' });
        await expect(discard).toBeEnabled();
        await expect(alert).toContainText(/lose access/i);
        await discard.click();
        await page.getByLabel('Display name').fill('Bea');
        await page.getByRole('button', { name: 'Create', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible();
        expect(attempts).toEqual([false]);
        await expect(other.getByRole('button', { name: 'Accept invitation' })).toBeHidden();
        await other.getByRole('button', { name: 'Cancel search' }).click();
    }
    finally {
        await other.close();
    }
});

for (const state of ['cleared', 'replaced']) {
    test(`Retry refuses a request ${state} by another tab`, async ({ page, context }) => {
        const creation = '**/guest-events/requests/*';
        const other = await context.newPage();
        await page.route(creation, async (route) => {
            const response = await route.fetch();
            expect(response.ok()).toBe(true);
            await route.abort();
        }, { times: 1 });
        await createGameNight(page);
        await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
        await createGameNight(other);
        await expect(other.getByRole('button', { name: 'Copy link' })).toBeVisible();
        if (state === 'replaced') {
            await other.getByRole('button', { name: 'Back to library' }).click();
            await expect(other.getByRole('button', { name: 'Host Game Night' })).toBeVisible();
            await other.route(creation, (route) => route.abort(), { times: 1 });
            await createGameNight(other);
            await expect(other.getByRole('button', { name: 'Retry' })).toBeVisible();
        }

        let sent = false;
        await page.route(creation, (route) => {
            sent = true;
            return route.continue();
        });
        await page.getByRole('button', { name: 'Retry' }).click();
        await expect.poll(async () => sent || await page.getByText(/no longer pending/).isVisible()).toBe(true);
        expect(sent).toBe(false);
        await expect(page.getByRole('button', { name: 'Retry' })).toBeHidden();
        if (state === 'replaced') {
            await other.getByRole('button', { name: 'Retry' }).click();
            await expect(other.getByRole('button', { name: 'Copy link' })).toBeVisible();
        }
    });
}

test('a damaged creation request offers discard instead of an impossible retry', async ({ page }) => {
    await page.route('**/guest-events/requests/*', (route) => route.abort());
    await createGameNight(page);
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    const store = '/@id/@shared-web/browser/auth/browser-credential-store.ts';
    for (
        const damage of [
            { guestSecret: undefined },
            { invitationSecret: undefined },
            { requestId: 'short' },
            { capacity: 3 },
            { lifetimeMs: 0 }
        ]
    ) {
        await page.evaluate(async ({ store, damage }) => {
            const { browserCredentialStore } = await import(store);
            const key = 'rallar.guest-event.create.' + JSON.stringify([location.origin, 'rallar-table', 'default']);
            const saved = JSON.parse(await browserCredentialStore.read(key));
            await browserCredentialStore.write(key, JSON.stringify({ ...saved, ...damage }));
        }, { store, damage });
        await createGameNight(page);
        await expect(page.getByRole('alert')).toContainText(/discard/i);
        await page.getByRole('button', { name: /Discard/ }).click();
        await page.getByLabel('Display name').fill('Alex');
        await page.getByRole('button', { name: 'Create' }).click();
        await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    }
});

test('explicit discard unblocks unsupported saved creation without erasing a replacement from another tab', async ({ page, context }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Host Game Night' }).click();
    await expect(page.getByLabel('Display name')).toBeVisible();
    await page.route('**/guest-events/requests/*', (route) => route.abort(), { times: 1 });
    const first = page.waitForRequest('**/guest-events/requests/*');
    await page.evaluate(async (modulePath) => {
        const { TemporaryRoomCreation } = await import(modulePath);
        const creation = new TemporaryRoomCreation({ applicationId: 'rallar-table', workspaceId: 'default' });
        await creation.startEvent({ displayName: 'Unrecognized', capacity: 6, courtCapacities: [2] }).catch(() =>
            undefined
        );
    }, '/@id/@shared-web/browser/rooms/entry/temporary-room-creation.ts');
    await first;

    await createGameNight(page);
    await expect(page.getByRole('alert')).toContainText(/discard/i);
    const other = await context.newPage();
    await createGameNight(other);
    await other.getByRole('button', { name: /Discard/ }).click();
    await other.route('**/guest-events/requests/*', (route) => route.abort(), { times: 1 });
    await other.getByLabel('Display name').fill('Bea');
    await other.getByRole('button', { name: 'Create' }).click();
    await expect(other.getByRole('alert')).toContainText(/Bea/);

    await page.getByRole('button', { name: /Discard/ }).click();
    await expect(page.getByLabel('Display name')).toBeVisible();
    await other.getByRole('button', { name: 'Retry' }).click();
    await expect(other.getByRole('button', { name: 'Copy link' })).toBeVisible();
});

test('lobby closure during first handshake returns to the library without a retry loop', async ({ page }) => {
    await page.routeWebSocket('**/table-round', (socket) => {
        socket.onMessage(() => socket.close({ code: 4004 }));
    });
    await createGameNight(page);
    await expect(page.getByRole('alert')).toContainText(/closed|unavailable/i);
    await expect(page.getByRole('button', { name: 'Retry' })).toBeHidden();
    await page.getByRole('button', { name: 'Back to library' }).click();
    await expect(page.getByRole('button', { name: 'Host Game Night' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resume Game Night' })).toBeHidden();
});

test('temporary failure during first handshake allows recovery', async ({ page }) => {
    let deny = true;
    await page.routeWebSocket('**/table-round', (socket) => {
        if (deny) {
            deny = false;
            socket.onMessage(() => socket.close({ code: 1013 }));
            return;
        }
        socket.connectToServer();
    });
    await createGameNight(page);
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible();
});
