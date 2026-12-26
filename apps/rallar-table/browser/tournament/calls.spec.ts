import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    admit,
    copyInvitation,
    createGameNight
} from '../game-night/guest-lobby.ts';
import { addPlayers, connectTablet } from './knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

// Keep the registered worker and simulate only the headless OS notification surface.
function installNotificationSurface() {
    const visible = new Set<Notification>();
    ServiceWorkerRegistration.prototype.showNotification = async (title, options) => {
        const notice = Object.create(Notification.prototype, {
            title: { value: title },
            body: { value: options?.body },
            data: { value: options?.data },
            tag: { value: options?.tag },
            close: { value: () => visible.delete(notice) }
        });
        visible.add(notice);
        document.body.dataset.delivered = String(Number(document.body.dataset.delivered ?? 0) + 1);
    };
    ServiceWorkerRegistration.prototype.getNotifications = async (options) =>
        [...visible].filter((notice) => !options?.tag || notice.tag === options.tag);
}

async function calls(phone: Page) {
    return phone.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        const notices = await registration.getNotifications();
        return notices.map(({ title, body, data, tag }) => ({ title, body, data, tag }));
    });
}

async function tap(phone: Page, data: object) {
    const [worker] = phone.context().serviceWorkers();
    await worker.evaluate(async (data) => {
        const pending: Promise<void>[] = [];
        dispatchEvent(Object.assign(new Event('notificationclick'), {
            notification: { data, close() {} },
            waitUntil: (task: Promise<void>) => pending.push(task)
        }));
        await Promise.all(pending);
    }, data);
}

async function enrollPhones(host: Page, phone: Page) {
    await phone.addInitScript(installNotificationSurface);
    await createGameNight(host, 2);
    await admit(phone, await copyInvitation(host), 'Bea');
    await host.getByRole('button', { name: 'Tournament Night' }).click();
    await host.getByRole('button', { name: 'Open registration' }).click();
    await host.getByRole('button', { name: 'Register myself' }).click();
    await expect(host.getByText('Your entry')).toBeVisible();
    await phone.getByRole('button', { name: 'Tournament Night' }).click();
    await phone.getByRole('button', { name: 'Register myself' }).click();
    await expect(host.getByRole('list', { name: 'Entrants' })).toContainText('Bea');
    await addPlayers(host, ['Cam', 'Dani']);
}

test('only the called player receives a private match notice and a tap never confirms a seat', async ({ page: host, browser }) => {
    test.setTimeout(60000);
    const phone = await browser.newPage({ permissions: ['notifications'] });
    const tablet = await browser.newPage();
    await enrollPhones(host, phone);
    await connectTablet(host, tablet);
    await host.getByRole('button', { name: 'Lock draw' }).click();
    await phone.getByRole('button', { name: 'Enable match calls' }).click({ timeout: 3000 });
    await expect(phone.getByRole('button', { name: 'Turn off match calls' })).toBeVisible();
    await host.getByRole('button', { name: 'Call match 2 · Station 1' }).click();
    await expect(phone.getByText('Table 1 · Station 1 · Called')).toBeVisible();
    expect(await calls(phone)).toHaveLength(0);
    await host.getByRole('button', { name: 'Call match 1 · Phones' }).click();
    const assignment = phone.getByRole('region', { name: 'Table 2', exact: true });
    await expect(phone.getByRole('status').filter({ hasText: 'Your match · Table 2' })).toBeVisible();
    await expect.poll(() => calls(phone)).toHaveLength(1);
    const [notice] = await calls(phone);
    expect(notice.title).toBe('Your match is ready');
    expect(notice.body).toBe('Open Tournament Night to check your table.');
    expect(notice.data).toEqual({ kind: 'table:match-call', clientId: expect.any(String), tag: notice.tag });
    await tap(phone, notice.data);
    await expect(assignment).toBeFocused();
    await expect(assignment.getByRole('button', { name: 'Ready · Seat 2' })).toBeEnabled();
    host.once('dialog', (dialog) => dialog.accept());
    await host.getByRole('button', { name: 'Reschedule match 1' }).click();
    await expect(assignment).toHaveCount(0);
    await expect.poll(() => calls(phone)).toHaveLength(0);
    await tap(phone, notice.data);
    await expect(phone.getByText('That match call has ended.')).toBeVisible();
    await phone.getByRole('button', { name: 'Turn off match calls' }).click();
    host.once('dialog', (dialog) => dialog.accept());
    await host.getByRole('button', { name: 'Reschedule match 2' }).click();
    await host.getByRole('button', { name: 'Call match 1 · Station 1' }).click();
    await expect(phone.getByRole('status').filter({ hasText: 'Your match · Table 1 · Station 1' })).toBeVisible();
    await expect(phone.getByRole('button', { name: /Ready · Seat/ })).toHaveCount(0);
    expect(await calls(phone)).toHaveLength(0);
    await Promise.all([tablet.close(), phone.close()]);
});

test('a new entrant on a reused phone must opt in separately', async ({ page }) => {
    await page.context().grantPermissions(['notifications']);
    await createGameNight(page);
    await page.getByRole('button', { name: 'Tournament Night' }).click();
    await page.getByRole('button', { name: 'Open registration' }).click();
    const enter = page.getByRole('button', { name: 'Register myself' });
    await enter.click();
    const enable = page.getByRole('button', { name: 'Enable match calls' });
    await enable.click();
    await expect(page.getByRole('button', { name: 'Turn off match calls' })).toBeVisible();
    await page.getByRole('button', { name: 'Withdraw' }).click();
    await page.getByRole('button', { name: 'Confirm withdrawal' }).click();
    await page.getByLabel('Your tournament name').fill('Hal');
    await enter.click();
    await expect(page.getByText('Your entry')).toBeVisible();
    await expect(enable).toBeVisible({ timeout: 2000 });
});

test('a lost poll during play does not call the same players twice but a replay does', async ({ page: host, browser }) => {
    test.setTimeout(65000);
    const phone = await browser.newPage({ permissions: ['notifications'] });
    await enrollPhones(host, phone);
    await host.getByRole('button', { name: 'Lock draw' }).click();
    await phone.getByRole('button', { name: 'Enable match calls' }).click();
    await expect(phone.getByRole('button', { name: 'Turn off match calls' })).toBeVisible();
    const call = host.getByRole('button', { name: 'Call match 1 · Phones' });
    await call.click();
    await expect.poll(() => calls(phone)).toHaveLength(1);
    const [first] = await calls(phone);
    await host.getByRole('button', { name: 'Ready · Seat 1' }).click();
    await phone.getByRole('button', { name: 'Ready · Seat 2' }).click();
    await expect(phone.getByRole('group', { name: 'Checkers board' })).toBeVisible();
    await dropOnePoll(phone);
    const offline = phone.getByText('Connection lost · reconnecting');
    await expect(offline).toBeVisible();
    await expect(offline).toBeHidden();
    await expect(phone.getByRole('button', { name: 'View match' })).toBeVisible();
    const deliveries = phone.locator('body');
    await expect(deliveries).toHaveAttribute('data-delivered', '1');
    host.once('dialog', (dialog) => dialog.accept());
    await host.getByRole('button', { name: 'Reschedule match 1' }).click();
    await call.click();
    await expect(deliveries).toHaveAttribute('data-delivered', '2');
    await tap(phone, first.data);
    await expect(phone.getByText('That match call has ended.')).toBeVisible();
    await expect(phone.getByRole('button', { name: 'Ready · Seat 2' })).toBeEnabled();
    await phone.close();
});

async function dropOnePoll(phone: Page) {
    let disconnect = true;
    await phone.routeWebSocket('**/table-tournament', (socket) => {
        if (disconnect) {
            disconnect = false;
            socket.onMessage(() => socket.close());
        }
        else {
            socket.connectToServer();
        }
    });
}
