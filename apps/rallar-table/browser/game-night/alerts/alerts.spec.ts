import {
    expect,
    test,
    type Page
} from '@playwright/test';

import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';

import { checkersTitle, play } from '../../players.ts';
import {
    admit,
    copyInvitation,
    createGameNight,
    expectVisitor,
    join,
    openInvitation,
    takeSeat
} from '../guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

async function readNextOffer(page: Page): Promise<CourtAlertMessage> {
    const response = await page.waitForResponse(async (response) =>
        response.url().endsWith('/event') && response.ok() && !!(await response.json())?.offer
    );
    const { lobby, offer } = await response.json();
    return {
        type: 'rallar-court-ready',
        lobby,
        offerRevision: offer.offerRevision,
        tag: crypto.randomUUID().replaceAll('-', '')
    };
}

async function launchAlert(page: Page, message: CourtAlertMessage) {
    const target = new URL('/', page.url());
    target.hash = new URLSearchParams({ courtAlert: JSON.stringify(message) }).toString();
    const returning = await page.context().newPage();
    await page.close();
    await openInvitation(returning, target.href);
    return returning;
}

test('a queued guest returns to the offered table without disturbing the other game', async ({ browser, page }) => {
    test.setTimeout(90000);
    const host = await browser.newPage();
    await createGameNight(host, 2);
    const link = await copyInvitation(host);
    const players: Page[] = [];
    for (const name of ['Ben', 'Cam', 'Dani', 'Eli']) {
        const player = await browser.newPage();
        await admit(player, link, name);
        await takeSeat(player);
        players.push(player);
    }
    await play(players[2], ['a3', 'b4']);
    await admit(page, link, 'Finn');
    await page.getByRole('button', { name: 'Play next' }).click();
    await expect(page.getByRole('button', { name: 'Leave queue' })).toBeVisible();
    const next = readNextOffer(page);
    const first = host.getByRole('region', { name: 'Table 1' });
    await first.getByRole('button', { name: 'Release table' }).click();
    await first.getByRole('button', { name: 'Confirm release' }).click();
    const message = await next;
    const opened = await launchAlert(page, message);
    await expect(opened.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await expect(opened.getByText(/ready at Table 1/)).toBeVisible();
    await opened.getByRole('button', { name: 'Take seat' }).click();
    await expect(opened.getByText('Waiting for opponent')).toBeVisible();
    const reopened = await launchAlert(opened, message);
    await expect(reopened.getByRole('button', { name: 'Resume seat' })).toBeEnabled();
    await expect(first.getByText('1 of 2 seats taken')).toBeVisible();
    await expect(host.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(6);
    await play(players[3], ['b6', 'a5']);
    await expect(players[2].getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveText(['a3–b4', 'b6–a5']);
    await Promise.all([...players, host].map((player) => player.close()));
});

async function requestTwoOffers(page: Page) {
    const playNext = page.getByRole('button', { name: 'Play next' });
    const first = readNextOffer(page);
    await playNext.click();
    const declined = await first;
    await page.getByRole('button', { name: 'Decline' }).click();
    await expect(playNext).toBeEnabled();
    const next = readNextOffer(page);
    await playNext.click();
    const current = await next;
    expect(current.offerRevision).toBeGreaterThan(declined.offerRevision);
    return { declined, current };
}

test('tapping a declined alert shows expiry even with a newer offer cached, until the newer alert is tapped', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await admit(page, await copyInvitation(host), 'Bea');
    const { declined, current } = await requestTwoOffers(page);
    await clickNotification(page, current);
    const returning = await launchAlert(page, declined);
    await expect(returning.getByText(/This table alert has expired/i)).toBeVisible();
    await expect(returning.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await expect(returning.getByRole('button', { name: 'Resume seat' })).toHaveCount(0);
    await clickNotification(returning, current);
    await expect(returning.getByText('Table alert opened.')).toBeVisible();
    await returning.reload();
    await expect(returning.getByText('Table alert opened.')).toBeVisible();
    const reopened = await launchAlert(returning, declined);
    const expired = reopened.getByText('This table alert has expired.');
    await expect(expired).toBeVisible();
    await reopened.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(expired).toHaveCount(0);
    await reopened.reload();
    await expect(reopened.getByText('Table alert opened.')).toBeVisible();
    await host.close();
});

test('an alert without guest access neither redeems an invitation nor enters the table', async ({ browser, page }) => {
    await createGameNight(page);
    const offer = readNextOffer(page);
    await page.getByRole('button', { name: 'Play next' }).click();
    const stranger = await browser.newPage();
    const target = new URL('/', page.url());
    target.hash = new URLSearchParams({ courtAlert: JSON.stringify(await offer) }).toString();
    await openInvitation(stranger, target.href);
    await expect(stranger.getByRole('alert')).toContainText(/invitation/i);
    await expect(stranger.getByRole('button', { name: 'Take seat' })).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(1);
    await stranger.close();
});

// Inject at the browser delivery boundary. The registered worker, click store and private read stay real.
async function clickNotification(page: Page, message: CourtAlertMessage) {
    const [worker] = page.context().serviceWorkers();
    const generic = await worker.evaluate(async (message) => {
        // A synthetic click cannot grant the user activation required by WindowClient.focus().
        const workerGlobal: object = globalThis;
        if ('WindowClient' in workerGlobal && typeof workerGlobal.WindowClient === 'function') {
            Object.defineProperty(workerGlobal.WindowClient.prototype, 'focus', {
                configurable: true,
                async value() {
                    return this;
                }
            });
        }
        const pending: Promise<void>[] = [];
        const waitUntil = (task: Promise<void>) => pending.push(task);
        const notice = Promise.withResolvers<boolean>();
        Object.defineProperty(ServiceWorkerRegistration.prototype, 'showNotification', {
            configurable: true,
            async value(title: string, options: NotificationOptions) {
                notice.resolve(
                    title === 'Your table is ready' && options.tag === message.tag &&
                        !JSON.stringify([title, options.body]).includes(message.lobby.groupId)
                );
                dispatchEvent(Object.assign(new Event('notificationclick'), {
                    notification: { data: options.data, close() {} },
                    waitUntil
                }));
            }
        });
        dispatchEvent(Object.assign(new Event('push'), { data: { json: () => message }, waitUntil }));
        if (!pending.length) {
            return false;
        }
        await Promise.all(pending);
        return notice.promise;
    }, message);
    expect(generic).toBe(true);
}

test('a worker denied cache access opens the offered table once through its scoped URL', async ({ page }) => {
    await createGameNight(page);
    const { declined, current } = await requestTwoOffers(page);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await clickNotification(page, declined);
    await expect(page.getByText('This table alert has expired.')).toBeVisible();
    const [worker] = page.context().serviceWorkers();
    const opened = await worker.evaluateHandle(() => {
        Object.defineProperty(globalThis, 'caches', {
            get() {
                throw new DOMException('Storage is blocked', 'SecurityError');
            }
        });
        // A synthetic click has no user activation. Capture the browser's launch request.
        const urls: string[] = [];
        const workerGlobal: object = globalThis;
        if ('clients' in workerGlobal && workerGlobal.clients instanceof Object) {
            Object.defineProperty(workerGlobal.clients, 'openWindow', {
                async value(url: string) {
                    urls.push(url);
                    return null;
                }
            });
        }
        return urls;
    });
    await clickNotification(page, current);
    const launches = await opened.jsonValue();
    expect(launches).toHaveLength(1);
    const returning = await page.context().newPage();
    await page.close();
    await openInvitation(returning, launches[0]);
    await expect(returning.getByText('Table alert opened.')).toBeVisible();
    const dismiss = returning.getByRole('button', { name: 'Dismiss', exact: true });
    await dismiss.click();
    await expect(dismiss).toHaveCount(0);
    await returning.reload();
    await expect(returning.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await expect(dismiss).toHaveCount(0);
});

test('an alert can be dismissed locally when the browser blocks cache access', async ({ page }) => {
    await createGameNight(page);
    const next = readNextOffer(page);
    await page.getByRole('button', { name: 'Play next' }).click();
    await page.context().addInitScript(() => {
        Object.defineProperty(window, 'caches', {
            get() {
                throw new DOMException('Storage is blocked', 'SecurityError');
            }
        });
    });
    const returning = await launchAlert(page, await next);
    const notice = returning.getByText('Table alert opened.');
    await expect(notice).toBeVisible();
    await returning.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(notice).toHaveCount(0);
    await returning.reload();
    await expect(returning.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await expect(notice).toHaveCount(0);
});

test('a warm click reopens the lobby and a fresh launch recovers the hint until a seat is taken', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await admit(page, await copyInvitation(host), 'Bea');
    const next = readNextOffer(page);
    await page.getByRole('button', { name: 'Play next' }).click();
    const message = await next;
    await page.getByRole('button', { name: 'Back to library' }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    await clickNotification(page, message);
    await expect(page.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    const cold = await page.context().newPage();
    await page.close();
    await cold.route('**/event', (route) => route.abort('failed'));
    await cold.goto('/');
    await expect(cold.getByRole('button', { name: 'Retry', exact: true })).toBeEnabled();
    await expect(cold.getByRole('button', { name: 'Take seat' })).toHaveCount(0);
    await cold.unroute('**/event');
    await cold.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(cold.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await expect(cold.getByText(/Table alert opened/i)).toBeVisible();
    await cold.getByRole('button', { name: 'Take seat' }).click();
    await expect(cold.getByText('Waiting for opponent')).toBeVisible();
    await cold.getByRole('button', { name: 'Back to library' }).click();
    await expect(cold.getByRole('button', { name: 'Resume Game Night' })).toBeVisible();
    await expect(cold.getByRole('button', { name: /Open table alert/i })).toHaveCount(0);
    await host.close();
});

test('two alerts leave an ongoing computer game playable until the guest chooses an evening', async ({ browser, page }) => {
    test.setTimeout(60000);
    const first = await browser.newPage();
    const second = await browser.newPage();
    const messages: CourtAlertMessage[] = [];
    for (const host of [first, second]) {
        await createGameNight(host, 1, host === first ? 'checkers' : 'battleship');
        await openInvitation(page, await copyInvitation(host));
        await join(page, 'Bea');
        await expectVisitor(page, host === first ? 'Checkers' : 'Battleship');
        const next = readNextOffer(page);
        await page.getByRole('button', { name: 'Play next' }).click();
        messages.push(await next);
    }
    await page.getByRole('button', { name: 'Back to library' }).click();
    await page.getByRole('button', { name: checkersTitle }).click();
    await page.getByRole('button', { name: 'Easy' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await expect(page.getByText('Your turn')).toBeVisible();
    for (const message of messages) {
        await clickNotification(page, message);
    }
    const choices = page.getByRole('button', { name: /Open table alert/i });
    await expect(choices).toHaveCount(2);
    await play(page, ['c3', 'd4']);
    await expect(page.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveCount(2);
    const returning = await page.context().newPage();
    await page.close();
    await returning.goto('/');
    await expect(returning.getByRole('heading', { name: 'Game library' })).toBeVisible();
    const checkers = await first.getByText(/^Game Night #/).innerText({ timeout: 3000 });
    const battleship = await second.getByText(/^Game Night #/).innerText({ timeout: 3000 });
    await returning.getByRole('button', { name: 'Dismiss ' + checkers }).click();
    await expect(returning.getByRole('button', { name: 'Open table alert for ' + checkers })).toHaveCount(0);
    await returning.getByRole('button', { name: 'Open table alert for ' + battleship }).click();
    await expectVisitor(returning, 'Battleship');
    await expect(returning.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await Promise.all([first.close(), second.close()]);
});

test('returning to a visible lobby keeps a previously verified alert dismissible during a slow refresh', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await admit(page, await copyInvitation(host), 'Bea');
    const next = readNextOffer(page);
    await page.getByRole('button', { name: 'Play next' }).click();
    await clickNotification(page, await next);
    const dismiss = page.getByRole('button', { name: 'Dismiss', exact: true });
    await expect(dismiss).toBeEnabled();
    const release = Promise.withResolvers<void>();
    await page.route('**/event', async (route) => {
        await release.promise;
        await route.continue();
    });
    try {
        const refreshing = page.waitForRequest('**/event');
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await refreshing;
        await dismiss.click({ timeout: 3000 });
        await expect(dismiss).toHaveCount(0);
    }
    finally {
        release.resolve();
        await host.close();
    }
});

test('a suspended clock keeps the alert until retry can check the deadline', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await admit(page, await copyInvitation(host), 'Bea');
    const next = readNextOffer(page);
    await page.getByRole('button', { name: 'Play next' }).click();
    const message = await next;
    await expect(page.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await page.evaluate(() => document.dispatchEvent(new Event('freeze')));
    await clickNotification(page, message);
    await expect(page.getByText('Waiting for server time')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Decline', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Take seat', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Retry table alert' }).click({ timeout: 3000 });
    await expect(page.getByText('Table alert opened.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Take seat', exact: true })).toBeEnabled();
    await host.close();
});

test('a newer alert cannot confirm the previous seat offer', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await admit(page, await copyInvitation(host), 'Bea');
    const next = readNextOffer(page);
    await page.getByRole('button', { name: 'Play next' }).click();
    const offer = await next;
    const alert = { ...offer, offerRevision: offer.offerRevision + 1 };
    await clickNotification(page, alert);
    await expect(page.getByRole('button', { name: 'Retry table alert' })).toBeEnabled({ timeout: 3000 });
    await expect(page.getByRole('button', { name: 'Take seat', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Take seat', exact: true })).toBeEnabled();
    await host.close();
});
