import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { register } from '../players.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });

if (process.env.TABLE_GAME_NIGHT_API === 'false') {
    test('a host can return to the library when Game Night creation is disabled', async ({ page }) => {
        await createGameNight(page);
        await expect(page.getByRole('alert')).toContainText(/disabled|not enabled|unavailable/i);
        await returnToLibrary(page);
    });
}
else {
    test('a signed-out host welcomes three visitors through one Game Night invitation', async ({ browser, page }) => {
        test.setTimeout(90000);
        await createGameNight(page);
        const link = await copyInvitation(page);
        const participants = page.getByRole('list', { name: 'Participants' }).getByRole('listitem');
        const bea = await browser.newPage({ viewport: { width: 360, height: 740 } });
        const cam = await browser.newPage();
        const dani = await browser.newPage();

        const qr = await page.getByRole('img', { name: 'Table invitation QR code' }).screenshot();
        await scanInvitation(bea, qr);
        await expect(bea.getByRole('button', { name: 'Join', exact: true })).toBeInViewport();
        await expect(participants).toHaveCount(1);
        await join(bea, 'Bea');
        await expectVisitor(bea);

        await openInvitation(cam, link);
        await join(cam, 'Cam');
        await expectVisitor(cam);

        await openInvitation(dani, link);
        await dani.route('**/guests/requests/*', async (route) => {
            const admission = await route.fetch();
            expect(admission.ok()).toBe(true);
            await route.abort('failed');
        }, { times: 1 });
        const dropped = dani.waitForEvent('requestfailed', (request) => request.url().includes('/guests/requests/'));
        await join(dani, 'Dani');
        await dropped;
        await expect(participants).toHaveCount(4);
        await dani.reload();
        await expectVisitor(dani);

        await openInvitation(cam, link);
        await expectVisitor(cam);
        await page.reload();
        await expect(participants).toHaveCount(4);
        for (const name of ['Alex', 'Bea', 'Cam', 'Dani']) {
            await expect(participants.filter({ hasText: name })).toBeVisible();
        }
        for (const player of [page, bea, cam, dani]) {
            await expectPrivateInvitation(player, link);
        }

        await returnToLibrary(page);
        await page.getByRole('button', { name: 'Resume Game Night' }).click();
        await expect(participants).toHaveCount(4);

        await returnToLibrary(dani);
        await openInvitation(dani, link);
        await expectVisitor(dani);
        await expect(dani.getByText('Dani', { exact: true })).toBeVisible();
        await expect(participants).toHaveCount(4);

        await page.getByRole('button', { name: 'Remove Dani' }).click();
        await page.getByRole('button', { name: 'Confirm remove' }).click();
        await expect(participants).toHaveCount(3);
        await expect(participants.filter({ hasText: 'Dani' })).toHaveCount(0);
        await expect(dani.getByRole('alert')).toContainText(/access|removed|closed/i);
        await openInvitation(dani, link);
        await expect(dani.getByRole('alert')).toContainText(/access|removed|closed/i);
        await expect(dani.getByRole('button', { name: 'Join', exact: true })).toBeHidden();
        await expect(participants).toHaveCount(3);

        await page.getByRole('button', { name: 'Close Game Night' }).click();
        await page.getByRole('button', { name: 'Confirm close' }).click();
        await expect(page.getByText(/closed/i)).toBeVisible();
        await expect(page.getByRole('button', { name: /Close Game Night|Copy link|Remove / })).toHaveCount(0);
        await expect(bea.getByText(/closed/i)).toBeVisible();
        const late = await browser.newPage();
        await openInvitation(late, link);
        await expect(late.getByRole('alert')).toContainText(/closed|expired/i);
        await returnToLibrary(late);
        await Promise.all([bea.close(), cam.close(), dani.close(), late.close()]);
    });

    test('a seventh visitor sees a full event before joining', async ({ page, browser }) => {
        test.setTimeout(90000);
        await createGameNight(page);
        const link = await copyInvitation(page);
        for (const name of ['Bea', 'Cam', 'Dani', 'Eli', 'Finn']) {
            const guest = await browser.newPage();
            await openInvitation(guest, link);
            await join(guest, name);
            await expectVisitor(guest);
            await guest.close();
        }
        const extra = await browser.newPage();
        await openInvitation(extra, link);
        await expect(extra.getByRole('alert')).toContainText(/full/i);
        await expect(extra.getByRole('button', { name: 'Join', exact: true })).toBeHidden();
        await returnToLibrary(extra);
        await extra.close();
    });

    test('a visitor can return to the same signed-in friend account', async ({ page, browser }) => {
        await createGameNight(page);
        const link = await copyInvitation(page);
        const guest = await browser.newPage();
        await guest.goto('/');
        await guest.getByRole('button', { name: 'Play with friends' }).click();
        await register(guest);
        const account = await guest.getByText(/Signed in as/).innerText();
        await openInvitation(guest, link);
        await join(guest, 'Bea');
        await expectVisitor(guest);
        await returnToLibrary(guest);
        await guest.getByRole('button', { name: 'Play with friends' }).click();
        await expect(guest.getByText(/Signed in as/)).toHaveText(account, { useInnerText: true });
        await guest.close();
    });
}

test('a malformed Game Night invitation never opens friend sign-in', async ({ page }) => {
    await page.goto('/#rallar-event?groupId=missing-scope');
    await expect(page.getByRole('alert')).toContainText(/invalid/i);
    await expect(page.getByLabel('Password')).toBeHidden();
    expect(new URL(page.url()).hash === '').toBe(true);
    await returnToLibrary(page);
});

async function createGameNight(page: Page) {
    await page.goto('/');
    const host = page.getByRole('button', { name: 'Host Game Night' });
    await expect(host).toBeVisible();
    await host.click();
    await page.getByLabel('Display name').fill('Alex');
    await page.getByRole('button', { name: /^Create/ }).click();
}

async function copyInvitation(page: Page) {
    await page.evaluate(() => {
        let copied = '';
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                writeText: async (text: string) => {
                    copied = text;
                },
                readText: async () => copied
            }
        });
    });
    await page.getByRole('button', { name: 'Copy link' }).click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    const url = new URL(link);
    expect(url.origin === new URL(page.url()).origin && url.pathname === '/' && url.search === '').toBe(true);
    expect(url.hash.startsWith('#rallar-event?')).toBe(true);
    const fields = new URLSearchParams(url.hash.split('?')[1]);
    expect(fields.size === 4 && ['applicationId', 'groupId', 'invite', 'workspaceId'].every((key) => fields.has(key)))
        .toBe(true);
    return link;
}

async function openInvitation(page: Page, link: string) {
    await page.goto('about:blank');
    await page.evaluate((invitation) => location.replace(invitation), link);
    await expect(page.getByRole('main')).toBeVisible();
    expect(new URL(page.url()).hash === '').toBe(true);
}

async function scanInvitation(page: Page, qr: Buffer) {
    await page.goto('/');
    await page.evaluate(async (src) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        const frame = document.createElement('canvas');
        frame.width = image.width;
        frame.height = image.height;
        const camera = async () => {
            const stream = frame.captureStream(10);
            const track = stream.getVideoTracks()[0];
            function drawFrame() {
                if (track.readyState === 'live') {
                    frame.getContext('2d')!.drawImage(image, 0, 0);
                    requestAnimationFrame(drawFrame);
                }
            }
            drawFrame();
            return stream;
        };
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: camera });
    }, 'data:image/png;base64,' + qr.toString('base64'));
    await page.getByRole('button', { name: 'Scan QR code' }).click();
}

async function join(page: Page, name: string) {
    await page.getByLabel('Display name').fill(name);
    await expect(page.getByLabel('Password')).toBeHidden();
    await page.getByRole('button', { name: 'Join', exact: true }).click();
}

async function expectVisitor(page: Page) {
    await expect(page.getByRole('heading', { name: 'Game Night lobby' })).toBeVisible();
    await expect(page.getByText(/Table 1.*Checkers/)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Participants' })).toBeHidden();
    await expect(page.getByRole('button', { name: /Close Game Night|Release|Transfer host|Remove / })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Back to library' })).toBeVisible();
}

async function expectPrivateInvitation(page: Page, link: string) {
    const invitation = new URLSearchParams(new URL(link).hash.split('?')[1]).get('invite');
    if (!invitation) {
        throw new Error('Missing participant invitation');
    }
    const session = await page.context().newCDPSession(page);
    const history = await session.send('Page.getNavigationHistory');
    await session.detach();
    const messages = await page.consoleMessages();
    const leak = (text: string) => text.includes(invitation) || /#rallar-event|guestSecret|invitationSecret/.test(text);
    expect(history.entries.some((entry) => leak(entry.url)), 'Invitation in browser history').toBe(false);
    expect(leak(await page.evaluate(() => JSON.stringify(window.history.state))), 'Invitation in history state').toBe(
        false
    );
    expect(messages.some((message) => leak(message.text())), 'Invitation in browser console').toBe(false);
}

async function returnToLibrary(page: Page) {
    await page.getByRole('button', { name: 'Back to library' }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
}
