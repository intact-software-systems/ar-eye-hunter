import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { register } from '../players.ts';
import {
    hostParty,
    letPeopleFind,
    members,
    visitParty
} from './gathering/households.ts';
import {
    admit,
    copyInvitation,
    createGameNight,
    expectVisitor,
    hostGameNight,
    join,
    openInvitation
} from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('closing the most recent evening keeps a different lobby available on the next launch', async ({ page, browser }) => {
    const first = await browser.newPage();
    const second = await browser.newPage();
    await createGameNight(first);
    await admit(page, await copyInvitation(first), 'Bea');
    await createGameNight(second, 1, 'battleship');
    await openInvitation(page, await copyInvitation(second));
    await join(page, 'Bea');
    await expectVisitor(page, 'Battleship');
    await page.getByRole('button', { name: 'Back to library' }).click();
    const resume = page.getByRole('button', { name: /Resume Game Night/ });
    await expect(resume).toHaveCount(2);
    await resume.first().click();
    await expectVisitor(page, 'Battleship');
    await second.getByRole('button', { name: 'Close Game Night' }).click();
    await second.getByRole('button', { name: 'Confirm close' }).click();
    await expect(page.getByText(/closed/i)).toBeVisible();
    await page.getByRole('button', { name: 'Back to library' }).click();
    await expect(resume).toHaveCount(1);
    await resume.click();
    await expectVisitor(page);
    await Promise.all([first.close(), second.close()]);
});

test('a guest removed while away cannot resume or silently rejoin', async ({ page, browser }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await admit(page, await copyInvitation(host), 'Bea');
    await page.getByRole('button', { name: 'Back to library' }).click();
    const resume = page.getByRole('button', { name: 'Resume Game Night' });
    await expect(resume).toBeVisible();
    await host.getByRole('button', { name: 'Remove Bea' }).click();
    await host.getByRole('button', { name: 'Confirm remove' }).click();
    const roster = host.getByRole('list', { name: 'Participants' }).getByRole('listitem');
    await expect(roster).toHaveCount(1);
    await resume.click();
    await expect(page.getByRole('alert')).toContainText(/access|removed|closed/i);
    await page.getByRole('button', { name: 'Back to library' }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    await expect(resume).toHaveCount(0);
    await expect(roster).toHaveCount(1);
    await host.close();
});

test('a lost guest grant does not turn Resume into a fresh admission', async ({ page, browser }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    const invitation = await copyInvitation(host);
    await admit(page, invitation, 'Bea');
    await page.getByRole('button', { name: 'Back to library' }).click();
    const resume = page.getByRole('button', { name: 'Resume Game Night' });
    await expect(resume).toBeVisible();

    const groupId = new URLSearchParams(new URL(invitation).hash.split('?')[1]).get('groupId');
    await page.evaluate(async ({ store, groupId }) => {
        const { browserCredentialStore } = await import(store);
        const key = 'rallar.session.guest.' + JSON.stringify([location.origin, 'rallar-table', 'default', groupId]);
        await browserCredentialStore.remove(key + '.event-access');
        await browserCredentialStore.remove(key);
    }, { store: '/@id/@shared-web/browser/auth/browser-credential-store.ts', groupId });
    await resume.click();
    await expect(page.getByRole('alert')).toContainText(/invitation/i);
    await page.getByRole('button', { name: 'Back to library' }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    await openInvitation(page, invitation);
    await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeVisible();
    await expect(host.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(2);
    await host.close();
});

test('a pending admission survives a lost reply and cold launch with the same request', async ({ page, browser }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await openInvitation(page, await copyInvitation(host));
    const admission = '**/guests/requests/*';
    await page.route(admission, async (route) => {
        expect((await route.fetch()).ok()).toBe(true);
        await route.abort('failed');
    });
    const first = page.waitForRequest(admission);
    await join(page, 'Bea');
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    const participants = host.getByRole('list', { name: 'Participants' }).getByRole('listitem');
    await expect(participants).toHaveCount(2);
    await page.getByRole('button', { name: 'Back to library' }).click();
    await expect(page.getByRole('button', { name: 'Resume Game Night' })).toBeVisible();
    const guest = page.context();
    await page.close();
    const returning = await guest.newPage();
    await returning.goto('/');
    const replay = returning.waitForRequest(admission);
    await returning.getByRole('button', { name: 'Resume Game Night' }).click();
    await expectVisitor(returning);
    expect((await first).url() === (await replay).url()).toBe(true);
    await expect(participants).toHaveCount(2);
    await host.close();
});

function denyVisitWrites(page: Page) {
    return page.addInitScript(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args) {
            if (this.transaction.db.name === 'rallar-custom-data') {
                throw new DOMException('Quota reached', 'QuotaExceededError');
            }
            return put.apply(this, args);
        };
    });
}

test('a quota failure saving a visit leaves a same-tab way back to the guest lobby', async ({ page, browser }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await denyVisitWrites(page);
    await admit(page, await copyInvitation(host), 'Bea');
    await page.getByRole('button', { name: 'Back to library' }).click();
    await page.getByRole('button', { name: 'Resume Game Night' }).click();
    await expectVisitor(page);
    await host.close();
});

if (process.env.TABLE_PARTIES !== 'false') {
    test('an admitted party guest can enter and resume in this tab when shortcut storage is full', async ({ page, browser }) => {
        const host = await browser.newPage();
        try {
            const address = '192.0.2.41';
            const party = 'Blue house';
            await hostParty(host, party, address);
            await denyVisitWrites(page);
            await visitParty({ address, party, host, phone: page, player: 'Bea' });
            await page.getByRole('button', { name: 'Back to library' }).click();
            await hostGameNight(page);
            await expect(page.getByRole('heading', { name: 'Game Night lobby' })).toBeVisible();
            await page.getByRole('button', { name: 'Back to library' }).click();
            await page.getByRole('button', { name: 'Resume party' }).click();
            await expect(page.getByRole('heading', { name: party, exact: true })).toBeVisible();
            await expect(members(host)).toHaveCount(2);
            await page.getByRole('button', { name: 'Back to library' }).click();
            await page.getByRole('button', { name: 'Resume Game Night' }).click();
            await expect(page.getByRole('button', { name: 'Close Game Night' })).toBeVisible();
        }
        finally {
            await host.close();
        }
    });
}

test('refused guest admission leaves no lobby to resume', async ({ page, browser }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    const invitation = await copyInvitation(host);
    await openInvitation(page, invitation);
    await page.route('**/guests/requests/*', (route) => route.continue({ postData: '{}' }), { times: 1 });
    await join(page, 'Bea');
    await expect(page.getByRole('alert')).toContainText(/try again/i);
    await page.getByRole('button', { name: 'Back to library' }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resume Game Night' })).toHaveCount(0);
    await openInvitation(page, invitation);
    await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeVisible();
    await expect(host.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(1);
    await host.close();
});

if (process.env.TABLE_PARTIES !== 'false') {
    test('switching accounts separates signed-in parties and keeps the guest visit private', async ({ browser, page }) => {
        test.setTimeout(60000);
        const host = await browser.newPage();
        await createGameNight(host);
        await admit(page, await copyInvitation(host), 'Bea');
        await page.getByRole('button', { name: 'Back to library' }).click();
        await page.getByRole('button', { name: 'Play with friends' }).click();
        await register(page);
        const party = page.getByRole('region', { name: 'Party', exact: true });
        const create = party.getByRole('button', { name: 'Create party' });
        await create.click();
        await expect(party.getByText(/Leader/)).toBeVisible();
        await page.getByRole('button', { name: 'Sign out' }).click();
        await expect(party).toHaveCount(0);
        await register(page);
        await expect(create).toBeEnabled();
        await expect(party.getByText(/Leader/)).toHaveCount(0);
        await page.getByRole('button', { name: /Game library/ }).click();
        await page.getByRole('button', { name: 'Resume Game Night' }).click();
        await expectVisitor(page);
        await expect(page.getByText('Bea', { exact: true })).toBeVisible();
        await expect(party).toHaveCount(0);
        await expect(host.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(2);
        await host.close();
    });
}

if (process.env.TABLE_NEARBY !== 'false') {
    test('a private evening stays off Nearby and cancelling the invitation preview takes no seat', async ({ browser, page }) => {
        test.setTimeout(60000);
        const phone = await browser.newPage();
        const address = { 'x-forwarded-for': '192.0.2.84' };
        await page.setExtraHTTPHeaders(address);
        await phone.setExtraHTTPHeaders(address);
        await createGameNight(page);
        const link = await copyInvitation(page);

        await phone.goto('/');
        const listing = phone.waitForResponse('**/nearby');
        await phone.getByRole('button', { name: 'Find nearby' }).click();
        const response = await listing;
        expect((await response.json()).rooms).toEqual([]);
        await expect(phone.getByText(/No tables nearby yet/)).toBeVisible();

        await openInvitation(phone, link);
        await expect(phone.getByRole('heading', { name: 'Join Game Night' })).toBeVisible();
        await phone.getByRole('button', { name: 'Back to library' }).click();
        await expect(phone.getByRole('heading', { name: 'Game library' })).toBeVisible();
        await expect(phone.getByRole('button', { name: 'Resume Game Night' })).toHaveCount(0);
        await expect(page.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(1);
        await admit(phone, link, 'Bea');
        await expect(phone.getByRole('region', { name: 'People nearby' })).toHaveCount(0);
        await phone.close();
    });

    test('a nearby visitor of a private table lands at that table and not in a party', async ({ browser, page }) => {
        test.setTimeout(90_000);
        const phone = await browser.newPage();
        const address = { 'x-forwarded-for': '192.0.2.85' };
        await page.setExtraHTTPHeaders(address);
        await phone.setExtraHTTPHeaders(address);
        await page.goto('/');
        await page.getByRole('button', { name: /Ludo/ }).click();
        await page.getByRole('button', { name: 'Friend' }).click();
        await page.getByRole('button', { name: '3 players' }).click();
        await page.getByRole('button', { name: 'Host private table' }).click();
        await letPeopleFind(page, 'table', 'Green sofa');
        await phone.goto('/');
        await phone.getByRole('button', { name: 'Find nearby' }).click();
        await phone.getByRole('button', { name: /Green sofa/ }).click();
        await phone.getByLabel('Display name').fill('Bea');
        await phone.getByRole('button', { name: 'Request to join' }).click();
        await page.getByRole('button', { name: /^Approve Bea/ }).click();
        await phone.getByRole('button', { name: 'Ready' }).click({ timeout: 30_000 });
        await page.getByRole('button', { name: 'Ready' }).click();
        await expect(page.getByText('Waiting for players · 2 of 3 ready')).toBeVisible({ timeout: 30_000 });
        await expect(phone.getByText('Waiting for players · 2 of 3 ready')).toBeVisible();
        await phone.close();
    });
}
