import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

import { COURT_ALERT_OPENED } from '@shared-web/browser/rooms/events/court-alert-click.ts';
import { AUTH_SESSION_STORAGE_KEY } from '@shared/api/api-config.ts';

import { FRIEND_PLAY_QUESTION } from '../../src/online/friend-play-lock.ts';
import { prepareDevice } from '../game-night/alerts/prepare-device.ts';
import { keepNotifications, push, readNotifications, tapNotifications } from '../install/worker-notifications.ts';
import { openPrivateLobby } from '../invitations/private-lobby.ts';
import { checkersTitle, play, register, type Account } from '../players.ts';
import { continueButton, signIn, waitsForFriend } from './continue-game.ts';
import { closeTable, endGame } from './end-game.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });

const phone = { viewport: { width: 390, height: 844 } };
const turnOn = (page: Page) => page.getByRole('button', { name: 'Tell me when it’s my turn' });
const turnOff = (page: Page) => page.getByRole('button', { name: 'Stop telling me' });
const board = (page: Page) => page.getByRole('group', { name: 'Checkers board' });

async function openPhone(browser: Browser, permission: NotificationPermission = 'granted'): Promise<Page> {
    const context = await browser.newContext(phone);
    const page = await context.newPage();
    await keepNotifications(page);
    await prepareDevice(page, permission);
    return page;
}

/** What the server would send about a move in this room. */
function turnAlert(groupId: string, moveNumber = 1) {
    return {
        type: 'rallar-your-turn',
        room: { applicationId: 'rallar-table', workspaceId: 'default', groupId },
        listId: 'match-first',
        moveNumber,
        tag: groupId.replaceAll('-', '').slice(0, 32).padEnd(32, '0').toLowerCase().replaceAll(/[^0-9a-f]/gu, '0')
    };
}

const readRoomId = (page: Page) => page.evaluate((): string => history.state.friendTable.groupId);

interface Table {
    readonly groupId: string;
    readonly account: Account;
}

/** The player on the phone creates a table with an account, and a friend on another device joins it. */
async function openTable(host: Page, guest: Page): Promise<Table> {
    await host.goto('/');
    await host.getByRole('button', { name: 'Join with code' }).click();
    const account = await register(host);
    await host.getByRole('button', { name: 'Game library' }).click();
    return { groupId: await createTable(host, guest, false), account };
}

async function createTable(host: Page, guest: Page, hasAccount: boolean): Promise<string> {
    await host.getByRole('button', { name: checkersTitle }).first().click();
    await host.getByRole('button', { name: 'Friend' }).click();
    await host.getByRole('button', { name: 'Create table' }).click();
    await expect(host.getByText(waitsForFriend)).toBeVisible({ timeout: 30000 });
    const link = await host.getByLabel('Table link').inputValue();
    await host.getByRole('button', { name: 'Reveal code' }).click();
    const code = await host.getByLabel('Join code').inputValue();
    await guest.goto(link);
    if (!hasAccount) {
        await register(guest);
    }
    await guest.getByLabel('Join code').fill(code, { timeout: 30000 });
    await guest.getByRole('button', { name: 'Join table' }).click();
    await expect(board(host)).toBeVisible({ timeout: 30000 });
    return await readRoomId(host);
}

/** The same as guests, each with a seat that only the own browser knows. */
async function openGuestTable(host: Page, guest: Page): Promise<string> {
    await guest.goto(await openPrivateLobby(host, checkersTitle));
    await guest.getByRole('button', { name: 'Join private table' }).click();
    await expect(board(host)).toBeVisible({ timeout: 30000 });
    return await readRoomId(host);
}

/** What this page asks of the server about its notifications, in order. */
function watchConsent(page: Page): string[] {
    const actions: string[] = [];
    page.on('request', (request) => {
        if (request.url().includes('/turn-alerts/requests/')) {
            actions.push(request.postDataJSON().action);
        }
    });
    return actions;
}

/** Closes the page of the phone, and keeps another one of the site so that its worker can be reached. */
async function putAway(context: BrowserContext, page: Page): Promise<Page> {
    const other = await context.newPage();
    await other.goto('/manifest.webmanifest');
    await page.close();
    return other;
}

test('a player turns notifications on with one tap, and the end of the game takes the consent with the seat', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await openPhone(browser);
    const guest = await browser.newPage();
    await openTable(host, guest);
    const consent = watchConsent(host);
    await expect(turnOn(host)).toBeVisible();
    await expect(host.locator('body')).not.toHaveAttribute('data-prompted');

    await turnOn(host).click();
    await expect(turnOff(host)).toBeVisible();
    await expect(turnOff(host)).toBeFocused();
    await expect(host.locator('body')).toHaveAttribute('data-prompted', 'tap');
    await expect(host.getByText('You get a notification when your friend has played.', { exact: false })).toBeVisible();

    // A later visit keeps the choice, and brings the server the address that the device has now.
    await host.getByRole('button', { name: 'Library' }).click();
    await continueButton(host).click();
    await expect(turnOff(host)).toBeVisible({ timeout: 30000 });
    await endGame(host);
    expect(consent).toEqual(['enable', 'enable']);
    await host.context().close();
    await guest.close();
});

test('a guest who closes the table turns the notifications off, because the membership stays', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await openPhone(browser);
    const guest = await browser.newPage();
    await openGuestTable(host, guest);
    await turnOn(host).click();
    await expect(turnOff(host)).toBeVisible();
    const withdrawn = host.waitForResponse('**/turn-alerts/requests/*');
    await endGame(host);
    const answer = await withdrawn;
    expect(answer.request().postDataJSON().action).toBe('disable');
    expect(answer.status()).toBe(200);
    await host.context().close();
    await guest.close();
});

test('a lost answer offers another try, and the player can turn the notifications off again', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await openPhone(browser);
    const guest = await browser.newPage();
    await openGuestTable(host, guest);
    await host.route('**/turn-alerts/requests/*', (route) => route.abort());
    await turnOn(host).click();
    await expect(host.getByText('Could not turn notifications on. Check your connection and try again.')).toBeVisible({
        timeout: 20000
    });
    await host.unroute('**/turn-alerts/requests/*');
    await turnOn(host).click();
    await turnOff(host).click();
    await expect(turnOn(host)).toBeVisible();
    await host.context().close();
    await guest.close();
});

test('the page offers nothing without a key at the server or with an earlier worker, and says what blocks the rest', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await openPhone(browser, 'denied');
    const guest = await browser.newPage();
    await openGuestTable(host, guest);
    await turnOn(host).click();
    await expect(host.getByText(/Notifications are blocked for Rallar Table/)).toBeVisible();
    await expect(turnOn(host)).toHaveCount(0);

    await host.route('**/room-event-alerts/public-key', (route) => route.fulfill({ json: { publicKey: null } }));
    const asked = host.waitForResponse('**/room-event-alerts/public-key');
    await host.reload();
    await asked;
    await expect(board(host)).toBeVisible({ timeout: 30000 });
    await expect(host.getByRole('region', { name: 'Turn notifications' })).toHaveCount(0);
    await host.unroute('**/room-event-alerts/public-key');

    // The release before this one answers the earlier question only.
    await host.addInitScript(() => {
        const send = ServiceWorker.prototype.postMessage;
        ServiceWorker.prototype.postMessage = function (message: string, options?: object) {
            if (message === 'table:check-alert-support') {
                Reflect.apply(send, this, [message, options]);
            }
        };
    });
    await host.reload();
    await expect(board(host)).toBeVisible({ timeout: 30000 });
    await host.waitForTimeout(3000);
    await expect(host.getByRole('region', { name: 'Turn notifications' })).toHaveCount(0);
    await host.context().close();
    await guest.close();
});

test('an iPhone outside the Home Screen says how to get there, and asks for no permission', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await openPhone(browser);
    const guest = await browser.newPage();
    await host.addInitScript(() => {
        Object.defineProperty(navigator, 'standalone', { value: false });
        Reflect.deleteProperty(window, 'PushManager');
    });
    await openTable(host, guest);
    await expect(host.getByText(/tap Share, then Add to Home Screen. Close this page. Open/))
        .toBeVisible();
    await expect(turnOn(host)).toHaveCount(0);
    await expect(host.locator('body')).not.toHaveAttribute('data-prompted');
    await host.context().close();
    await guest.close();
});

test('the worker words a turn, replaces an older one, and keeps quiet about what it does not know', async ({ page }) => {
    await keepNotifications(page);
    await page.goto('/');
    const message = turnAlert('0123456789abcdef');
    expect(await push(page, message)).toBe(1);
    expect(await push(page, { ...message, moveNumber: 2 })).toBe(1);
    expect(await readNotifications(page)).toEqual([
        { title: 'Checkers', body: 'Your friend has played. Open the game.', tag: message.tag }
    ]);
    for (
        const other of [
            { ...message, room: { ...message.room, applicationId: 'another-game' } },
            { ...message, moveNumber: 'two' },
            { type: 'from-a-later-release' },
            null,
            '{'
        ]
    ) {
        expect(await push(page, other)).toBe(0);
    }
});

test('a tap opens the game in a closed app, and after the sign-in when that has ended', async ({ browser }) => {
    test.setTimeout(180000);
    const host = await openPhone(browser);
    const guest = await browser.newPage();
    const { groupId, account } = await openTable(host, guest);
    await turnOn(host).click();
    await expect(turnOff(host)).toBeVisible();
    await play(host, ['a3', 'b4']);
    await expect(guest.getByRole('listitem')).toHaveCount(1);
    const phone = host.context();
    const pocket = await putAway(phone, host);
    await play(guest, ['b6', 'a5']);

    expect(await push(pocket, turnAlert(groupId, 2))).toBe(1);
    const [address] = await tapNotifications(pocket);
    const opened = await phone.newPage();
    await opened.goto(address);
    await expect(opened.getByRole('listitem')).toHaveText(['a3–b4', 'b6–a5'], { timeout: 30000 });
    expect(new URL(opened.url()).hash).toBe('');

    // The server no longer accepts the login that the browser kept.
    await opened.evaluate((key) => {
        const session = JSON.parse(localStorage.getItem(key)!);
        localStorage.setItem(key, JSON.stringify({ ...session, accessToken: 'ended' }));
    }, AUTH_SESSION_STORAGE_KEY);
    await opened.close();
    await push(pocket, turnAlert(groupId, 2));
    const [second] = await tapNotifications(pocket);
    const late = await phone.newPage();
    await late.goto(second);
    await expect(late.getByText('Sign in to continue at this table.')).toBeVisible({ timeout: 30000 });
    await signIn(late, account);
    await expect(late.getByRole('listitem')).toHaveText(['a3–b4', 'b6–a5'], { timeout: 30000 });
    await endGame(late);
    await phone.close();
    await guest.close();
});

test('a tap brings the other game up in the open tab, and waits there for a move that is on its way', async ({ browser }) => {
    test.setTimeout(180000);
    const host = await openPhone(browser);
    const guest = await browser.newPage();
    const { groupId: first } = await openTable(host, guest);
    await play(host, ['a3', 'b4']);
    await expect(guest.getByRole('listitem')).toHaveCount(1);
    await host.getByRole('button', { name: 'Game library' }).click();
    await guest.getByRole('button', { name: 'Game library' }).click();
    const second = await createTable(host, guest, true);
    expect(second).not.toBe(first);

    const release = Promise.withResolvers<void>();
    await host.route('**/move-list/requests/**', async (route) => {
        await release.promise;
        await route.continue();
    });
    await play(host, ['c3', 'd4']);
    await push(host, turnAlert(first, 2));
    expect(await tapNotifications(host)).toEqual([]);
    await expect(host.getByText('Your move is still on its way. The other game opens once it has arrived.'))
        .toBeVisible();
    release.resolve();
    await expect(guest.getByRole('listitem')).toHaveText(['c3–d4'], { timeout: 20000 });
    await expect(host.getByRole('listitem')).toHaveText(['a3–b4'], { timeout: 30000 });
    await host.context().close();
    await guest.close();
});

test('with two tabs a tap on a turn reaches the one with friend play, and a table alert the one in front', async ({ browser }) => {
    test.setTimeout(180000);
    const host = await openPhone(browser);
    const guest = await browser.newPage();
    const { groupId: first } = await openTable(host, guest);
    await play(host, ['a3', 'b4']);
    await expect(guest.getByRole('listitem')).toHaveCount(1);
    await host.getByRole('button', { name: 'Library' }).click();
    await guest.getByRole('button', { name: 'Library' }).click();
    await createTable(host, guest, true);
    const front = await host.context().newPage();
    await front.goto('/');
    await front.bringToFront();

    await push(front, turnAlert(first, 2));
    expect(await tapNotifications(front)).toEqual([]);
    await expect(host.getByRole('listitem')).toHaveText(['a3–b4'], { timeout: 30000 });
    await expect(front.getByRole('heading', { name: 'Game library' })).toBeVisible();

    const { room: lobby, tag } = turnAlert(first);
    await push(front, { type: 'rallar-court-ready', lobby, offerRevision: 1, tag });
    for (const page of [host, front]) {
        await page.evaluate((opened) => {
            navigator.serviceWorker.addEventListener('message', ({ data }) => {
                if (data === opened) {
                    document.body.dataset.called = 'true';
                }
            });
        }, COURT_ALERT_OPENED);
    }
    expect(await tapNotifications(front)).toEqual([]);
    await expect(front.locator('body')).toHaveAttribute('data-called', 'true');
    await expect(host.locator('body')).not.toHaveAttribute('data-called');
    await expect(host.getByRole('listitem')).toHaveText(['a3–b4']);
    await host.context().close();
    await guest.close();
});

for (const tabs of [1, 2]) {
    test(`a tap opens the game although the tab with friend play does not answer, with ${tabs} open`, async ({ browser }) => {
        test.setTimeout(60000);
        const host = await openPhone(browser);
        // A page of a browser test counts as visible and is never frozen, so this one only leaves the question open.
        await host.addInitScript((question) => {
            navigator.serviceWorker?.addEventListener('message', (event) => {
                if (event.data === question) {
                    event.stopImmediatePropagation();
                }
            });
        }, FRIEND_PLAY_QUESTION);
        await openPrivateLobby(host, checkersTitle);
        if (tabs === 2) {
            const front = await host.context().newPage();
            await front.goto('/');
            await front.bringToFront();
            await expect(front.getByRole('heading', { name: 'Game library' })).toBeVisible();
        }
        await push(host, turnAlert('0123456789abcdef'));
        expect(await tapNotifications(host)).toEqual([]);
        await expect(host.getByText('Sign in to continue at this table.')).toBeVisible({ timeout: 30000 });
        await host.context().close();
    });
}

test('a tap in a running computer game asks first, and a table that is gone says so', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await openPhone(browser);
    await openPrivateLobby(host, checkersTitle);
    const groupId = await readRoomId(host);
    await closeTable(host);
    await host.getByRole('button', { name: checkersTitle }).click();
    await host.getByRole('button', { name: 'Easy' }).click();
    await host.getByRole('button', { name: /Start game/ }).click();
    await push(host, turnAlert(groupId));
    await tapNotifications(host);
    await host.getByRole('button', { name: 'Not now' }).click();
    await play(host, ['c3', 'd4']);
    await expect(host.getByRole('listitem')).toHaveCount(2);

    await push(host, turnAlert(groupId));
    await tapNotifications(host);
    await host.getByRole('button', { name: 'Open Checkers' }).click();
    await expect(host.getByText('Cannot resume this table. It was ended, or its time is over.')).toBeVisible({
        timeout: 30000
    });
    await host.context().close();
});

test('a guest gets back to the seat, and the game in view closes what told of it', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await openPhone(browser);
    const guest = await browser.newPage();
    const groupId = await openGuestTable(host, guest);
    await turnOn(host).click();
    await expect(turnOff(host)).toBeVisible();

    expect(await push(host, turnAlert(groupId))).toBe(1);
    await expect.poll(() => readNotifications(host)).toEqual([]);
    await expect(board(host)).toBeVisible();

    const phone = host.context();
    const pocket = await putAway(phone, host);
    await push(pocket, turnAlert(groupId));
    const [address] = await tapNotifications(pocket);
    const opened = await phone.newPage();
    await opened.goto(address);
    await expect(board(opened)).toBeVisible({ timeout: 30000 });
    await phone.close();
    await guest.close();
});

test('signing out withdraws the notifications of every table of the account', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await openPhone(browser);
    const guest = await browser.newPage();
    await openTable(host, guest);
    await turnOn(host).click();
    await expect(turnOff(host)).toBeVisible();
    await host.getByRole('button', { name: 'Library' }).click();
    await host.getByRole('button', { name: 'Join with code' }).click();
    const withdrawn = host.waitForResponse('**/turn-alerts/requests/*');
    await host.getByRole('button', { name: 'Sign out' }).click();
    const answer = await withdrawn;
    expect(answer.request().postDataJSON().action).toBe('disable');
    expect(await answer.json()).toEqual({ status: 'disabled' });
    await expect(host.getByLabel('Username')).toBeVisible();
    await host.context().close();
    await guest.close();
});
