import { randomUUID } from 'node:crypto';

import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { play, readBoard } from '../players.ts';
import {
    admit,
    copyInvitation,
    createGameNight,
    expectVisitor,
    takeSeat
} from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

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
    await secondTable.getByRole('button', { name: 'Confirm release' }).click();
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
    expect((await bea.request.fetch(release)).ok()).toBe(true);
    const stale = await bea.request.post(new URL(randomUUID(), release.url()).href, {
        headers: await release.allHeaders(),
        data: release.postDataBuffer()
    });
    expect(stale.status()).toBe(400);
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
