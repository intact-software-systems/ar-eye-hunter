import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { readFullStackConfig, uniqueSuffix } from './full-stack-helpers.ts';

const config = readFullStackConfig();
const FIRST_PASSWORD = 'a-forgotten-password';
const NEW_PASSWORD = 'a new password of my own';
const PASSWORD_SET = 'You can now sign in in your game with the new password.';

test.describe('a player sets a new password', () => {
    test.skip(!config.enabled, config.skipReason);

    test(
        'with the link that the administrator copies from the console',
        async ({ page, browser, request }, testInfo) => {
            const username = await registerPlayer(request);
            await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
            await page.setViewportSize({ width: 390, height: 844 });
            await openAccounts(page);
            await makeCode(page, `no-${username}`);
            await expect(page.getByRole('alert')).toContainText('Account not found');
            await makeCode(page, username);
            await expect(page.getByText(`Code for ${username}:`)).toBeVisible();
            await page.screenshot({ path: testInfo.outputPath('console-code.png'), fullPage: true });
            const [link, code] = [await copy(page, 'link'), await copy(page, 'code')];
            expect(new URL(link).search).toBe('');

            const phone = await browser.newContext({ viewport: { width: 320, height: 640 }, hasTouch: true });
            const player = await phone.newPage();
            const requested: string[] = [];
            player.on('request', (sent) => requested.push(sent.url().split('#')[0]));
            await player.goto(link);

            await expect(player.getByText(`For the account ${username}.`)).toBeVisible();
            expect(new URL(player.url()).hash).toBe('');
            await expectFitsWidth(player);
            const password = player.getByLabel('New password', { exact: true });
            await password.fill(NEW_PASSWORD);
            await player.getByRole('button', { name: 'Show new password' }).tap();
            await expect(password).toHaveAttribute('type', 'text');
            await player.screenshot({ path: testInfo.outputPath('password-page.png'), fullPage: true });
            await player.getByRole('button', { name: 'Set password' }).tap();

            await expect(player.getByText(PASSWORD_SET)).toBeVisible();
            await expect(player.getByRole('heading', { name: 'Your new password is set' })).toBeFocused();
            await player.screenshot({ path: testInfo.outputPath('password-set.png'), fullPage: true });
            expect(await signIn(request, username, NEW_PASSWORD)).toBe(200);
            expect(await signIn(request, username, FIRST_PASSWORD)).toBe(401);
            expect(requested.filter((url) => url.includes(code) || url.includes(username))).toEqual([]);

            await player.goto(link);
            await setPassword(player, 'yet another password');
            await expect(player.getByRole('alert')).toContainText('This code does not work.');
            await expectFitsWidth(player);
            expect(await signIn(request, username, NEW_PASSWORD)).toBe(200);
            await phone.close();
        }
    );

    test('with a typed code, and once more when the answer was lost', async ({ page, request }) => {
        const username = await registerPlayer(request);
        const code = await issueCode(request, username);
        await page.setViewportSize({ width: 320, height: 640 });
        await page.goto('/password/');
        await expectFitsWidth(page);
        const sent: string[] = [];
        await page.route('**/api/auth/password/reset/requests/*', async (route) => {
            sent.push(route.request().url());
            if (sent.length > 1) {
                await route.continue();
                return;
            }
            await route.fetch();
            await route.abort('connectionreset');
        });

        await page.getByLabel('Username', { exact: true }).fill(username);
        await page.getByLabel('Code', { exact: true }).fill(code.toLowerCase().replaceAll('-', ' '));
        await setPassword(page, NEW_PASSWORD);
        await expect(page.getByRole('alert')).toHaveText('Could not reach the server. Try again in a moment.');
        await page.getByRole('button', { name: 'Set password' }).click();

        await expect(page.getByText(PASSWORD_SET)).toBeVisible();
        expect(sent).toEqual([sent[0], sent[0]]);
        expect(await signIn(request, username, NEW_PASSWORD)).toBe(200);
    });

    test('with the current password, which must be right', async ({ page, request }) => {
        const username = await registerPlayer(request);
        await page.goto('/password/');
        await page.getByLabel('My current password').check();
        await page.getByLabel('Username', { exact: true }).fill(username);
        await page.getByLabel('Current password', { exact: true }).fill('a guess');
        await setPassword(page, NEW_PASSWORD);
        await expect(page.getByRole('alert')).toHaveText('Wrong username or password.');

        const signedOut = page.waitForResponse('**/api/auth/logout/requests/*');
        await page.getByLabel('Current password', { exact: true }).fill(FIRST_PASSWORD);
        await page.getByRole('button', { name: 'Set password' }).click();

        await expect(page.getByText(PASSWORD_SET)).toBeVisible();
        expect((await signedOut).status()).toBe(200);
        expect(await signIn(request, username, NEW_PASSWORD)).toBe(200);
        expect(await signIn(request, username, FIRST_PASSWORD)).toBe(401);
    });

    test('and learns that the account is blocked, or that the link has expired', async ({ page, request }) => {
        const username = await registerPlayer(request);
        const administrator = await signInAdministrator(request);
        const code = await issueCode(request, username);
        const blocked = await administrator(`accounts/block`, { username });
        expect(blocked.status()).toBe(200);

        await page.goto(`/password/#${new URLSearchParams({ username, code: 'AAAA-AAAA-AAAA-AAAA', until: '1' })}`);
        await setPassword(page, NEW_PASSWORD);
        await expect(page.getByRole('alert')).toHaveText(
            'This link has expired. Ask the person who invited you for a new link.'
        );
        // The same tab: only the part behind the `#` changes.
        await page.goto(`/password/#${new URLSearchParams({ username, code })}`);
        await expect(page.getByRole('alert')).toHaveCount(0);
        await setPassword(page, NEW_PASSWORD);

        await expect(page.getByText(`But the account ${username} is blocked`)).toBeVisible();
        expect(await signIn(request, username, NEW_PASSWORD)).toBe(401);
    });
});

async function openAccounts(page: Page): Promise<void> {
    await page.goto('/?provider=browser-rallar&experience=recipe-console&view=advanced');
    await page.getByLabel('Username', { exact: true }).fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('admin');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('Player accounts', { exact: true }).click({ timeout: 15_000 });
}

async function makeCode(page: Page, username: string): Promise<void> {
    await page.getByLabel('Account username', { exact: true }).fill(username);
    await page.getByRole('button', { name: 'Make a code', exact: true }).click();
}

async function copy(page: Page, what: 'link' | 'code'): Promise<string> {
    await page.getByRole('button', { name: `Copy ${what}`, exact: true }).click();
    await expect(page.getByText(what === 'link' ? 'Link copied.' : 'Code copied.', { exact: true })).toBeVisible();
    return await page.evaluate(() => navigator.clipboard.readText());
}

async function setPassword(page: Page, password: string): Promise<void> {
    await page.getByLabel('New password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Set password' }).click();
}

async function expectFitsWidth(page: Page): Promise<void> {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(
        0
    );
}

async function registerPlayer(request: APIRequestContext): Promise<string> {
    const username = `forgot-${uniqueSuffix()}`;
    const registered = await postAuth(request, 'register', { username, password: FIRST_PASSWORD });
    expect(registered.status(), await registered.text()).toBe(201);
    return username;
}

async function signIn(request: APIRequestContext, username: string, password: string): Promise<number> {
    return (await postAuth(request, 'login', { username, password })).status();
}

async function postAuth(request: APIRequestContext, operation: 'login' | 'register', data: object) {
    return await request.post(`${config.apiBaseUrl}/api/auth/${operation}/requests/${crypto.randomUUID()}`, { data });
}

async function signInAdministrator(request: APIRequestContext) {
    const { accessToken, clientId } = await (await postAuth(request, 'login', { username: 'admin', password: 'admin' }))
        .json();
    return async (operation: string, data: object) =>
        await request.post(`${config.apiBaseUrl}/api/admin/operations/${operation}/requests/${crypto.randomUUID()}`, {
            data,
            headers: { authorization: `Bearer ${accessToken}`, 'x-client-id': clientId }
        });
}

async function issueCode(request: APIRequestContext, username: string): Promise<string> {
    const issued = await (await signInAdministrator(request))('accounts/password-reset', { username });
    expect(issued.status()).toBe(200);
    return (await issued.json()).code;
}
