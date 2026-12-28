import { randomUUID } from 'node:crypto';

import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { play, readBoard } from '../players.ts';
import { hostParty, joinGameNight, members, pairParties, resumeParty, visitParty } from './gathering/households.ts';
import {
    admit,
    copyInvitation,
    createGameNight,
    expectVisitor,
    finishCheckers,
    hostGameNight,
    openInvitation,
    releaseTable,
    replayEventRequest,
    takeSeat
} from './guest-lobby.ts';
import { issue, redeem } from './transfer-steps.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('two parties gather independently, share an evening and return to their own houses', async ({ browser, page: alex }) => {
    test.setTimeout(180000);
    const [bea, cam, dan, eli, finn] = await Promise.all(
        Array.from({ length: 5 }, () => browser.newPage({ viewport: { width: 390, height: 760 } }))
    );
    const a = { host: alex, party: 'Blue house', address: '192.0.2.11' };
    const b = { host: dan, party: 'Red house', address: '192.0.2.12' };
    try {
        await Promise.all([a, b].map(({ host, party, address }) => hostParty(host, party, address)));
        await Promise.all([
            visitParty({ ...a, phone: bea, player: 'Bea' }),
            visitParty({ ...b, phone: eli, player: 'Eli' })
        ]);
        await Promise.all([
            visitParty({ ...a, phone: cam, player: 'Cam' }),
            visitParty({ ...b, phone: finn, player: 'Finn' })
        ]);
        await expect(members(alex)).toHaveCount(3);
        await expect(members(dan)).toHaveCount(3);
        const blue = await members(alex).allTextContents();
        const red = await members(dan).allTextContents();
        await resumeParty(bea, a.party);
        await hostGameNight(alex);
        const link = await copyInvitation(alex);
        await alex.getByRole('button', { name: 'Back to library' }).click();
        await alex.getByRole('button', { name: 'Resume Game Night' }).click();
        await pairParties(alex, dan);
        const participants = alex.getByRole('list', { name: 'Participants' }).getByRole('listitem');
        await finn.getByRole('button', { name: 'Stay in party' }).click();
        await expect(participants).toHaveCount(1);
        await Promise.all([
            joinGameNight(bea, 'Bea'),
            joinGameNight(cam, 'Cam'),
            joinGameNight(dan, 'Dan'),
            joinGameNight(eli, 'Eli')
        ]);
        await expect(participants).toHaveCount(5);
        await expect(members(finn)).toHaveCount(3);
        await joinGameNight(finn, 'Finn');
        await expect(participants).toHaveCount(6);
        const seventh = await browser.newPage();
        try {
            await openInvitation(seventh, link);
            await expect(seventh.getByRole('alert')).toContainText(/full/i);
            await expect(seventh.getByRole('button', { name: 'Join', exact: true })).toBeHidden();
        }
        finally {
            await seventh.close();
        }
        await takeSeat(bea);
        await expect(bea.getByText('Waiting for opponent')).toBeVisible();
        await takeSeat(eli);
        await play(bea, ['c3', 'd4']);
        await expectMoves(eli, ['c3–d4']);
        await eli.reload();
        await expect(bea.getByText(/Waiting for reconnect/)).toBeVisible();
        await eli.getByRole('button', { name: 'Resume seat' }).click();
        await expectMoves(eli, ['c3–d4']);
        await finishCheckers(bea, eli);
        await releaseTable(alex);
        await takeSeat(bea);
        await expect(bea.getByText('Waiting for opponent')).toBeVisible();
        await takeSeat(finn);
        await play(bea, ['a3', 'b4']);
        await expectMoves(finn, ['a3–b4']);
        await releaseTable(alex);
        await expect(participants).toHaveCount(6);
        await Promise.all([
            ...[alex, bea, cam].map((phone) => resumeParty(phone, a.party)),
            ...[dan, eli, finn].map((phone) => resumeParty(phone, b.party))
        ]);
        await expect(members(alex)).toHaveText(blue);
        await expect(members(dan)).toHaveText(red);
    }
    finally {
        await Promise.all([bea, cam, dan, eli, finn].map((page) => page.close()));
    }
});

test('a nearby visitor joins a private Game Night by name and resumes without a link', async ({ browser, page }) => {
    test.skip(process.env.TABLE_NEARBY === 'false', 'Requires nearby discovery');
    const visitor = await browser.newPage({ viewport: { width: 375, height: 730 } });
    try {
        await Promise.all(
            [page, visitor].map((phone) => phone.setExtraHTTPHeaders({ 'x-forwarded-for': '192.0.2.71' }))
        );
        await createGameNight(page);
        await page.getByLabel('Public label').fill('Green sofa');
        await page.getByRole('button', { name: 'Show nearby' }).click();
        await visitor.goto('/');
        await visitor.getByRole('button', { name: 'Find nearby' }).click();
        await visitor.getByRole('button', { name: /Green sofa/ }).click();
        await visitor.getByLabel('Display name').fill('Bea');
        await visitor.getByRole('button', { name: 'Request to join' }).click();
        await page.getByRole('button', { name: /^Approve Bea/ }).click();
        await expectVisitor(visitor);
        await visitor.reload();
        await expectVisitor(visitor);
        await expect(page.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(2);
    }
    finally {
        await visitor.close();
    }
});

test('the host can offer hosting to one namesake by their visible participant code', async ({ browser, page }) => {
    await createGameNight(page);
    const link = await copyInvitation(page);
    const first = await browser.newPage();
    const second = await browser.newPage();
    await admit(first, link, 'Bea');
    await admit(second, link, 'Bea');
    const guests = page.getByRole('listitem').filter({ hasText: 'Bea' });
    await expect(guests).toHaveCount(2);
    const code = await second.getByText(/^#[A-Z0-9]+$/).innerText();
    const recipient = guests.filter({ hasText: code });
    await recipient.getByRole('button', { name: 'Offer hosting to Bea ' + code }).click();
    await expect(second.getByRole('button', { name: 'Accept hosting' })).toBeEnabled();
    await expect(first.getByRole('button', { name: 'Accept hosting' })).toBeHidden();
    await Promise.all([first.close(), second.close()]);
});

test('a seated successor rotates one table for queued watchers while the other game continues', async ({ browser, page: alex }) => {
    test.setTimeout(120000);
    await createGameNight(alex, 2);
    const link = await copyInvitation(alex);
    const bea = await browser.newPage();
    const cam = await browser.newPage();
    const dani = await browser.newPage({ viewport: { width: 375, height: 745 } });
    const eli = await browser.newPage();
    const finn = await browser.newPage();
    await admit(bea, link, 'Bea');
    await admit(cam, link, 'Cam');
    await admit(dani, link, 'Bea');
    await admit(eli, link, 'Eli');
    await admit(finn, link, 'Finn');
    await expect(alex.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(6);
    for (const player of [bea, cam, dani, eli]) {
        await takeSeat(player);
    }
    await expect(bea.getByRole('region', { name: 'Table 1' }).getByText('You · Red')).toBeVisible();
    await expect(dani.getByRole('region', { name: 'Table 2' }).getByText('You · Red')).toBeVisible();
    const opening = await readBoard(dani);
    await dani.evaluate(() => window.scrollTo(0, 0));
    await expect(dani.getByRole('group', { name: 'Checkers board' })).toBeInViewport({ ratio: 1 });
    for (const watcher of [alex, finn]) {
        const table = watcher.getByRole('region', { name: watcher === alex ? 'Table 1' : 'Table 2' });
        await table.getByRole('button', { name: 'Watch' }).click();
        await watcher.getByRole('button', { name: 'Play next' }).click();
        await expect(watcher.getByRole('button', { name: 'Leave queue' })).toBeVisible();
        await expect(table.getByRole('button', { name: 'c3 red' })).toBeDisabled();
    }
    await play(bea, ['c3', 'd4']);
    await play(dani, ['a3', 'b4']);
    await expectMoves(alex, ['c3–d4']);
    await expectMoves(finn, ['a3–b4']);

    const offer = alex.getByRole('button', { name: /Offer hosting to Bea .*Table 1/ });
    const accept = bea.getByRole('button', { name: 'Accept hosting' });
    await offer.click();
    await expect(accept).toBeEnabled();
    await expect(dani.getByRole('button', { name: 'Accept hosting' })).toBeHidden();
    await expect(cam.getByRole('button', { name: 'Accept hosting' })).toBeHidden();
    await expect(bea.getByRole('list', { name: 'Participants' })).toBeHidden();
    await alex.getByRole('button', { name: 'Cancel hosting offer' }).click();
    await expect(accept).toBeHidden();
    let interruptStatus = true;
    await bea.routeWebSocket('**/table-round', async (socket) => {
        if (interruptStatus) {
            interruptStatus = false;
            await socket.close({ code: 4001 });
            return;
        }
        socket.connectToServer();
    });
    await offer.click();
    await accept.click();
    await expectVisitor(alex);
    await expect(alex.getByRole('button', { name: 'Leave queue' })).toBeVisible();
    await expect(bea.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(6);
    expect(await copyInvitation(bea) === link).toBe(true);
    await expectMaskedHost(bea);
    const secondTable = bea.getByRole('region', { name: 'Table 2' });
    await secondTable.getByRole('button', { name: 'Reconnect table status' }).click();
    await expect(secondTable.getByRole('status')).toContainText('Ivory to move');
    await play(cam, ['f6', 'e5']);
    await play(eli, ['b6', 'a5']);
    await expectMoves(alex, ['c3–d4', 'f6–e5']);
    await expectMoves(finn, ['a3–b4', 'b6–a5']);

    await expect(secondTable.getByRole('status')).toContainText('Red to move');
    await dani.getByRole('button', { name: 'Leave round' }).click();
    await dani.getByRole('button', { name: 'Confirm leave' }).click();
    await expect(secondTable.getByRole('status')).toContainText('Round interrupted');
    await secondTable.getByRole('button', { name: 'Release table' }).click();
    const sent = bea.waitForRequest('**/event/requests/*');
    await secondTable.getByRole('button', { name: 'End interrupted round' }).click();
    const release = await sent;
    for (const watcher of [alex, finn]) {
        await expect(watcher.getByText('Your seat is ready at Table 2')).toBeVisible();
        await watcher.getByRole('button', { name: 'Take seat' }).click();
    }
    for (const player of [alex, finn]) {
        await expect(player.getByRole('region', { name: 'Table 2' }).getByText(/You · (Red|Ivory)/)).toBeVisible();
        expect(await readBoard(player)).toEqual(opening);
        await expectMoves(player, []);
    }
    const [red, ivory] = await alex.getByText('You · Red').isVisible() ? [alex, finn] : [finn, alex];
    await expect(ivory.getByText('You · Ivory')).toBeVisible();
    await play(red, ['e3', 'd4']);
    await expectMoves(ivory, ['e3–d4']);
    await expect(secondTable.getByRole('status')).toContainText('Ivory to move');

    // Replay the accepted request, then submit the same old occurrence under a fresh request ID.
    const replay = await replayEventRequest(bea, release);
    expect(replay >= 200 && replay < 300).toBe(true);
    expect(await replayEventRequest(bea, release, randomUUID())).toBe(400);
    await play(ivory, ['b6', 'a5']);
    await play(bea, ['d4', 'f6']);
    for (const player of [bea, cam]) {
        await expectMoves(player, ['c3–d4', 'f6–e5', 'd4–f6']);
    }
    for (const former of [dani, eli]) {
        await expect(former.getByRole('button', { name: 'Play next' })).toBeEnabled();
        await former.getByRole('region', { name: 'Table 2' }).getByRole('button', { name: 'Watch' }).click();
    }
    for (const player of [alex, finn, dani, eli]) {
        await expectMoves(player, ['e3–d4', 'b6–a5']);
    }
    await Promise.all([bea.close(), cam.close(), dani.close(), eli.close(), finn.close()]);
});

test('a present player claims hosting after the real host absence grace period', async ({ browser, page }) => {
    test.setTimeout(210000);
    const host = await browser.newPage();
    const observer = await browser.newPage();
    await createGameNight(host);
    const link = await copyInvitation(host);
    await admit(page, link, 'Bea');
    await admit(observer, link, 'Cam');
    await takeSeat(page);
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
    const claim = page.getByRole('button', { name: 'Claim hosting' });
    await expect(claim).toBeHidden();
    const beforeLoss = performance.now();
    await host.close();
    await expect(claim).toBeEnabled({ timeout: 170000 });
    expect(performance.now() - beforeLoss).toBeGreaterThanOrEqual(120000);
    const otherClaim = observer.getByRole('button', { name: 'Claim hosting' });
    await expect(otherClaim).toBeEnabled();
    await claim.click();
    await expect(otherClaim).toBeHidden();
    await expectVisitor(observer);
    await expect(page.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(3);
    await expect(page.getByRole('button', { name: 'Release table' })).toBeEnabled();
    await takeSeat(observer);
    await play(page, ['c3', 'd4']);
    await expectMoves(observer, ['c3–d4']);
    await observer.close();
});

async function expectMoves(page: Page, moves: string[]) {
    await expect(page.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveText(moves);
}

async function expectMaskedHost(page: Page) {
    const guest = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Remove Guest' }) });
    await expect(guest.getByRole('button', { name: 'Offer hosting to Guest' })).toBeEnabled();
    const principal = /guest-[a-f0-9]{64}/;
    expect(principal.test(await page.getByRole('main').ariaSnapshot())).toBe(false);
    await guest.getByRole('button', { name: 'Remove Guest' }).click();
    await expect(page.getByText(/End Guest #[A-Z0-9]+’s access/)).toBeVisible();
    expect(principal.test(await page.getByRole('main').ariaSnapshot())).toBe(false);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
}

test('two groups find opponents on separate networks without discovery', async ({ browser, page: alex }) => {
    test.skip(
        process.env.TABLE_MATCHMAKING === 'false' || process.env.TABLE_PARTIES === 'false',
        'Matched evening profile'
    );
    test.setTimeout(180000);
    const [bea, cam, dan, eli, tablet] = await Promise.all(
        Array.from({ length: 5 }, () => browser.newPage({ viewport: { width: 390, height: 760 } }))
    );
    const a = { host: alex, party: 'Blue house', address: '192.0.2.11' };
    const b = { host: dan, party: 'Red house', address: '192.0.2.12' };
    try {
        await Promise.all([a, b].map(({ host, party, address }) => hostParty(host, party, address)));
        await Promise.all([
            visitParty({ ...a, phone: bea, player: 'Bea' }),
            visitParty({ ...b, phone: eli, player: 'Eli' })
        ]);
        await visitParty({ ...a, phone: cam, player: 'Cam' });
        await expect(members(alex)).toHaveCount(3);
        await expect(members(dan)).toHaveCount(2);
        await findOpponents(alex, dan);
        await cam.getByRole('button', { name: 'Stay in party' }).click();
        const participants = alex.getByRole('list', { name: 'Participants' }).getByRole('listitem');
        await expect(participants).toHaveCount(1);
        await Promise.all([joinGameNight(bea, 'Bea'), joinGameNight(dan, 'Dan'), joinGameNight(eli, 'Eli')]);
        await expect(participants).toHaveCount(4);
        await expect(members(cam)).toHaveCount(3);
        await joinGameNight(cam, 'Cam');
        await expect(participants).toHaveCount(5);
        await playAcrossParties({ alex, bea, cam, dan, eli, tablet });
        await Promise.all([resumeParty(alex, a.party), resumeParty(cam, a.party), resumeParty(dan, b.party, 2)]);
    }
    finally {
        await Promise.all([bea, cam, dan, eli, tablet].map((page) => page.close()));
    }
});

async function findOpponents(host: Page, other: Page) {
    const find = host.getByRole('button', { name: 'Find another party' });
    await find.click();
    await host.getByRole('button', { name: 'Cancel search' }).click();
    await find.click();
    await expect(host.getByText(/Searching for another party/)).toBeVisible();
    await other.getByRole('button', { name: 'Find another party' }).click();
    await expect(host.getByText(/Party of 2 found/)).toBeVisible();
    await expect(other.getByText(/Party of 3 found/)).toBeVisible();
    await host.getByRole('button', { name: 'Host matched Game Night' }).click();
    await host.getByLabel('Display name').fill('Alex');
    const creation = '**/guest-events/requests/*';
    await host.route(creation, async (route) => {
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        await route.abort();
    }, { times: 1 });
    const original = host.waitForRequest(creation);
    await host.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(host.getByRole('alert')).toContainText(/Checkers.*Alex.*two tables/);
    const replay = host.waitForRequest(creation);
    await host.getByRole('button', { name: 'Retry' }).click();
    const [first, retried] = await Promise.all([original, replay]);
    expect(first.url() === retried.url() && first.postData() === retried.postData()).toBe(true);
    await expect(host.getByText('Waiting for the other host.')).toBeVisible();
    await expect(host.getByRole('button', { name: /Copy link|Invite another party|Show nearby/ })).toHaveCount(0);
    await other.getByRole('button', { name: 'Accept invitation' }).click();
    await expect(host.getByText('Invitation accepted.')).toBeVisible();
    await host.reload();
    await expect(host.getByText('Invitation accepted.')).toBeVisible();
}

async function playAcrossParties(
    { alex, bea, cam, dan, eli, tablet }: Record<'alex' | 'bea' | 'cam' | 'dan' | 'eli' | 'tablet', Page>
) {
    await expectOffer(bea, 1);
    await expectOffer(cam, 2);
    const code = await issue(bea);
    const locator = await bea.getByLabel('Transfer link', { exact: true }).inputValue();
    expect(locator.includes(code)).toBe(false);
    await tablet.goto(locator);
    await expect(tablet.getByRole('heading', { name: 'Move your place here' })).toBeVisible();
    expect(new URL(tablet.url()).hash).toBe('');
    await expect(tablet.getByRole('button', { name: 'Join', exact: true })).toHaveCount(0);
    await redeem(tablet, code);
    await expect(tablet.getByText(/Your seat is ready at Table 1/)).toBeVisible();
    await tablet.reload();
    await tablet.getByRole('button', { name: 'Take seat' }).click();
    await cam.getByRole('button', { name: 'Take seat' }).click();
    await expectOffer(dan, 1);
    await expectOffer(eli, 2);
    await dan.getByRole('button', { name: 'Take seat' }).click();
    await eli.getByRole('button', { name: 'Take seat' }).click();
    await play(tablet, ['c3', 'd4']);
    await expectMoves(dan, ['c3–d4']);
    await play(cam, ['a3', 'b4']);
    await expectMoves(eli, ['a3–b4']);
    await dan.reload();
    await dan.getByRole('button', { name: 'Resume seat' }).click();
    await expectMoves(dan, ['c3–d4']);
    await releaseTable(alex.getByRole('region', { name: 'Table 1', exact: true }));
    await releaseTable(alex.getByRole('region', { name: 'Table 2', exact: true }));
    await takeSeat(cam);
    await takeSeat(dan);
    await play(cam, ['c3', 'd4']);
    await expectMoves(dan, ['c3–d4']);
    await releaseTable(alex);
}

async function expectOffer(player: Page, table: number) {
    await player.getByRole('button', { name: 'Play next' }).click();
    await expect(player.getByText('Your seat is ready at Table ' + table, { exact: false })).toBeVisible();
}
