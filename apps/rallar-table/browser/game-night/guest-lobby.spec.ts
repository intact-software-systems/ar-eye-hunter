import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { checkersTitle, register } from '../players.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });

if (process.env.TABLE_GAME_NIGHT_API === 'false') {
    test('a host can return to the library when Game Night creation is disabled', async ({ page }) => {
        await createGameNight(page);
        await expect(page.getByRole('alert')).toContainText(/disabled|not enabled|unavailable/i);
        await returnToLibrary(page);
    });
}
else {
    test('a malformed fragment cannot replace a newly created lobby on reload', async ({ page }) => {
        await createGameNight(page);
        await expect(page.getByText(/You are hosting/)).toBeVisible();
        await page.evaluate(() => location.assign('#rallar-event?groupId=missing-scope'));
        await expect.poll(() => new URL(page.url()).hash === '').toBe(true);
        await page.reload();
        await expect(page.getByText(/You are hosting/)).toBeVisible();
    });

    test('a host cannot submit creation twice while the first request is pending', async ({ page }) => {
        const release = Promise.withResolvers<void>();
        const path = '**/guest-events/requests/*';
        await page.route(path, async (route) => {
            await release.promise;
            await route.continue();
        });
        const sent = page.waitForRequest(path);
        await createGameNight(page);
        await sent;
        try {
            await expect(page.getByRole('button', { name: /^Create/ })).toBeDisabled();
        }
        finally {
            release.resolve();
        }
        await expect(page.getByText(/You are hosting/)).toBeVisible();
    });

    test('a malformed fragment is scrubbed without leaving a computer game', async ({ page }) => {
        await page.goto('/');
        await page.getByRole('button', { name: checkersTitle }).click();
        await page.getByRole('button', { name: 'Easy' }).click();
        await page.getByRole('button', { name: /Start game/ }).click();
        await expect(page.getByText('Your turn')).toBeVisible();
        await page.evaluate(() => location.assign('#rallar-event?groupId=missing-scope'));
        await expect.poll(() => new URL(page.url()).hash === '').toBe(true);
        await expect(page.getByText('Your turn')).toBeVisible();
    });

    test('a pasted invitation in the library opens privately even on repeat visits', async ({ page, browser }) => {
        await createGameNight(page);
        const link = await copyInvitation(page);
        const guest = await browser.newPage();
        await guest.goto('/');
        await expect(guest.getByRole('heading', { name: 'Game library' })).toBeVisible();
        await guest.evaluate((invitation) => location.assign(invitation), link);
        await expect.poll(() => new URL(guest.url()).hash === '').toBe(true);
        await expectPrivateInvitation(guest, link);
        await join(guest, 'Bea');
        await expectVisitor(guest);
        await returnToLibrary(guest);
        await guest.evaluate((invitation) => location.assign(invitation), link);
        await expectVisitor(guest);
        await expectPrivateInvitation(guest, link);
        await guest.close();
    });

    test('a canceled host form and a malformed invitation preserve a paused lobby', async ({ page }) => {
        await createGameNight(page);
        await expect(page.getByText(/You are hosting/)).toBeVisible();
        await returnToLibrary(page);
        await page.getByRole('button', { name: 'Host Game Night' }).click();
        await expect(page.getByLabel('Display name')).toBeVisible();
        await returnToLibrary(page);
        const resume = page.getByRole('button', { name: 'Resume Game Night' });
        await expect(resume).toBeVisible();
        await page.evaluate(() => location.assign('#rallar-event?groupId=missing-scope'));
        await expect(page.getByRole('alert')).toContainText(/invalid/i);
        await returnToLibrary(page);
        await resume.click();
        await expect(page.getByText(/You are hosting/)).toBeVisible();
    });

    test('a closed event is explained when the visitor submits an earlier preview', async ({ page, browser }) => {
        await createGameNight(page);
        const guest = await browser.newPage();
        await openInvitation(guest, await copyInvitation(page));
        await expect(guest.getByLabel('Display name')).toBeVisible();
        await page.getByRole('button', { name: 'Close Game Night' }).click();
        await page.getByRole('button', { name: 'Confirm close' }).click();
        await expect(page.getByText(/closed/i)).toBeVisible();
        await join(guest, 'Bea');
        await expect(guest.getByRole('alert')).toContainText(/closed|expired/i);
        await expect(guest.getByRole('button', { name: 'Join', exact: true })).toBeHidden();
        await returnToLibrary(guest);
        await guest.close();
    });

    test('a refused join can be corrected while the invitation is still available', async ({ page, browser }) => {
        await createGameNight(page);
        const guest = await browser.newPage();
        await openInvitation(guest, await copyInvitation(page));
        await guest.route('**/guests/requests/*', (route) => route.continue({ postData: '{}' }), { times: 1 });
        const refused = guest.waitForResponse('**/guests/requests/*');
        await join(guest, 'Bea');
        expect((await refused).status()).toBe(400);
        await expect(guest.getByRole('alert')).toContainText(/try again/i);
        await join(guest, 'Bea');
        await expectVisitor(guest);
        await guest.close();
    });

    test('a pending close blocks removal and identifies the action to retry', async ({ page, browser }) => {
        await createGameNight(page);
        const guest = await browser.newPage();
        await openInvitation(guest, await copyInvitation(page));
        await join(guest, 'Bea');
        await expectVisitor(guest);
        await page.getByRole('button', { name: 'Remove Bea' }).click();
        const remove = page.getByRole('button', { name: 'Confirm remove' });
        await expect(remove).toBeEnabled();
        const release = Promise.withResolvers<void>();
        await page.route('**/event/requests/*', async (route) => {
            await release.promise;
            await route.abort('failed');
        });
        await page.getByRole('button', { name: 'Close Game Night' }).click();
        const sent = page.waitForRequest('**/event/requests/*');
        await page.getByRole('button', { name: 'Confirm close' }).click();
        await sent;
        try {
            await expect(remove).toBeDisabled();
        }
        finally {
            release.resolve();
        }
        const retry = page.getByRole('button', { name: /retry.*clos/i });
        await expect(retry).toBeEnabled();
        await expect(remove).toBeDisabled();
        await page.unroute('**/event/requests/*');
        await page.route('**/groups/*/event', (route) => route.abort('failed'));
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect(page.getByRole('list', { name: 'Participants' })).toBeHidden();
        await page.unroute('**/groups/*/event');
        await expect(page.getByRole('list', { name: 'Participants' })).toBeVisible();
        await expect(retry).toBeEnabled();
        await retry.click();
        await expect(guest.getByText(/closed/i)).toBeVisible();
        await guest.close();
    });

    for (const recover of ['retry', 'resume']) {
        test('a host can ' + recover + ' the original event after lost presence', async ({ page }) => {
            const presence = '**/groups/*/sessions/*/requests/*';
            await page.route(presence, (route) => route.abort('failed'));
            const sent = page.waitForRequest(presence);
            await createGameNight(page);
            const first = await sent;
            await expect(page.getByRole('alert')).toContainText(/connection/i);
            await page.unroute(presence);
            if (recover === 'retry') {
                await page.getByRole('button', { name: /Retry/ }).click();
            }
            else {
                await returnToLibrary(page);
                await page.getByRole('button', { name: 'Resume Game Night' }).click();
            }
            await expect(page.getByText(/You are hosting/)).toBeVisible();
            const link = await copyInvitation(page);
            const room = new URLSearchParams(new URL(link).hash.split('?')[1]).get('groupId');
            expect(first.url().includes('/groups/' + room + '/')).toBe(true);
        });
    }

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
