import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { prepareDevice } from './alerts/prepare-device.ts';
import {
    admit,
    copyInvitation,
    createGameNight,
    expectVisitor,
    openInvitation,
    releaseTable,
    takeSeat
} from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

const moved = 'Your place moved to another device.';
const transferPath = '**/event/guest/requests/*';

async function issue(source: Page) {
    await source.getByRole('button', { name: 'Get transfer code' }).click();
    const code = await source.getByLabel('Transfer code', { exact: true }).inputValue();
    expect(code.length).toBe(12);
    return code;
}

async function redeem(target: Page, code: string) {
    const field = target.getByLabel('Transfer code', { exact: true });
    await expect(field).toBeEditable();
    await field.fill(code);
    await target.getByRole('button', { name: 'Transfer my place' }).click();
}

async function readOffer(page: Page) {
    const response = await page.waitForResponse(async (response) =>
        response.url().endsWith('/event') && response.ok() && !!(await response.json()).offer
    );
    return response.json();
}

test('a cancelled transfer leaves the offer on the original device', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    const invitation = await copyInvitation(host);
    await admit(page, invitation, 'Bea');
    await page.getByRole('button', { name: 'Play next' }).click();
    await expect(page.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    const cancelled = await issue(page);
    await page.reload();
    await page.getByRole('button', { name: 'Cancel transfer' }).click();
    await expect(page.getByText('Transfer cancelled.')).toBeVisible();
    const target = await browser.newPage();
    await openInvitation(target, invitation);
    const refusal = target.waitForResponse(transferPath);
    await redeem(target, cancelled);
    expect((await refusal).ok()).toBe(false);
    await expect(target.getByRole('alert')).toBeVisible();
    await expect(target.getByRole('button', { name: 'Take seat' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Take seat' }).click();
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Get transfer code' })).toHaveCount(0);
    await Promise.all([host.close(), target.close()]);
});

test('an offered guest recovers a lost transfer reply without resetting the deadline or carrying over consent', async ({ browser, page }) => {
    test.setTimeout(60000);
    const host = await browser.newPage();
    await createGameNight(host);
    const invitation = await copyInvitation(host);
    await prepareDevice(page, 'granted');
    await admit(page, invitation, 'Bea');
    const original = readOffer(page);
    await page.getByRole('button', { name: 'Play next' }).click();
    const { lobby, offer } = await original;
    const notify = 'Notify me when my table is ready';
    await page.getByRole('button', { name: notify }).click();
    await expect(page.getByText(/Table alerts are on/i)).toBeVisible();
    const code = await issue(page);

    const target = await browser.newPage();
    await prepareDevice(target, 'granted');
    await openInvitation(target, invitation);
    let request = '';
    await target.route(transferPath, async (route) => {
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        request = response.url();
        await route.abort('failed');
    }, { times: 1 });
    await redeem(target, code);
    await expect(target.getByRole('alert')).toBeVisible();
    await expect(page.getByText(moved)).toBeVisible();
    await openInvitation(target, invitation);
    const replay = target.waitForResponse(transferPath);
    const recovered = readOffer(target);
    await redeem(target, code);
    const response = await replay;
    expect(response.ok() && response.url() === request).toBe(true);
    expect(Number.isSafeInteger(offer.deadline) && (await recovered).offer.deadline === offer.deadline).toBe(true);
    await expectVisitor(target);
    await expect(target.getByText('Bea', { exact: true })).toBeVisible();
    await expect(target.getByRole('button', { name: notify })).toBeEnabled();
    await expect(target.locator('body')).not.toHaveAttribute('data-prompted');
    await target.getByRole('button', { name: notify }).click();
    await expect(target.getByText(/Table alerts are on/i)).toBeVisible();

    const tag = crypto.randomUUID().replaceAll('-', '');
    const message = { type: 'rallar-court-ready', lobby, offerRevision: offer.offerRevision, tag };
    const url = new URL('/', page.url());
    url.hash = new URLSearchParams({ courtAlert: JSON.stringify(message) }).toString();
    await openInvitation(page, url.href);
    await expect(page.getByText(moved)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Take seat' })).toHaveCount(0);
    await target.getByRole('button', { name: 'Take seat' }).click();
    await expect(target.getByText('Waiting for opponent')).toBeVisible();
    await expect(host.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(2);
    await Promise.all([host.close(), target.close()]);
});

test('an explicit invitation can move an offered place back to its original device', async ({ browser, page }) => {
    test.setTimeout(60000);
    const host = await browser.newPage();
    const second = await browser.newPage();
    await createGameNight(host);
    const invitation = await copyInvitation(host);
    await admit(page, invitation, 'Bea');
    const original = readOffer(page);
    await page.getByRole('button', { name: 'Play next' }).click();
    const { offer } = await original;
    await openInvitation(second, invitation);
    await redeem(second, await issue(page));
    await expect(page.getByText(moved)).toBeVisible();

    const returning = await issue(second);
    await openInvitation(page, invitation);
    await expect(page.getByText(moved)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Join', exact: true })).toHaveCount(0);
    const restored = readOffer(page);
    await redeem(page, returning);
    expect((await restored).offer.deadline).toBe(offer.deadline);
    await expect(second.getByText(moved)).toBeVisible();
    await page.getByRole('button', { name: 'Take seat' }).click();
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
    const roster = host.getByRole('list', { name: 'Participants' }).getByRole('listitem');
    await expect(roster).toHaveCount(2);
    await expect(roster.filter({ hasText: 'Bea' })).toHaveCount(1);
    await Promise.all([host.close(), second.close()]);
});

test('a full lobby moves the second queued guest ahead of the third without creating a new guest', async ({ browser, page }) => {
    test.setTimeout(90000);
    const host = await browser.newPage();
    await createGameNight(host);
    const invitation = await copyInvitation(host);
    const first = await browser.newPage();
    const last = await browser.newPage();
    const red = await browser.newPage();
    const ivory = await browser.newPage();
    for (const [seat, name] of [[red, 'Cam'], [ivory, 'Dani']] as const) {
        await admit(seat, invitation, name);
        await takeSeat(seat);
    }
    for (const [guest, name] of [[first, 'Eli'], [page, 'Bea'], [last, 'Finn']] as const) {
        await admit(guest, invitation, name);
        await guest.getByRole('button', { name: 'Play next' }).click();
        await expect(guest.getByRole('button', { name: 'Leave queue' })).toBeEnabled();
    }
    const code = await issue(page);
    const target = await browser.newPage();
    await openInvitation(target, invitation);
    await expect(target.getByRole('alert')).toContainText(/full/i);
    await expect(target.getByRole('button', { name: 'Join', exact: true })).toHaveCount(0);
    await redeem(target, code);
    await expect(target.getByRole('button', { name: 'Leave queue' })).toBeEnabled();
    await expect(page.getByText(moved)).toBeVisible();
    await releaseTable(host);
    for (const guest of [first, target]) {
        await guest.getByRole('button', { name: 'Take seat' }).click();
    }
    await expect(last.getByRole('button', { name: 'Leave queue' })).toBeEnabled();
    await expect(host.getByText('2 of 2 seats taken')).toBeVisible();
    const roster = host.getByRole('list', { name: 'Participants' }).getByRole('listitem');
    await expect(roster).toHaveCount(6);
    await expect(roster.filter({ hasText: 'Bea' })).toHaveCount(1);
    await Promise.all([host, red, ivory, first, last, target].map((guest) => guest.close()));
});
