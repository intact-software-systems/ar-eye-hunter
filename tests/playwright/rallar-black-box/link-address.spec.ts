import { expect, test, type Page } from '@playwright/test';

/** The page of these tests is served from a loopback address and built without addresses of its own. */
const FOREIGN_API = { apiBaseUrl: 'https://foreign.test' };
const FOREIGN_CONTROL = { controlUrl: 'wss://foreign.test/control' };
const ADVANCED = '/?provider=browser-rallar&experience=legacy&workspace=black-box-runner&tab=recipes';
const CONSOLE = '/?provider=browser-rallar&v=1&experience=recipe-console&view=execute';
const AGENT =
    '/?provider=browser-rallar&experience=legacy&workspace=black-box-runner&tab=local-workbench&mode=control&autoConnect=1&rallarRestoreSession=1&runId=run&agentId=agent';

/** Every address outside the page's own server that the page asks; each answers with an empty object. */
async function recordAddresses(page: Page, baseURL: string): Promise<string[]> {
    const addresses: string[] = [];
    const own = new URL(baseURL).origin;
    await page.route((url) => url.origin !== own, async (route) => {
        addresses.push(route.request().url());
        await route.fulfill({
            json: {},
            headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
        });
    });
    await page.routeWebSocket(/\/control/, (socket) => {
        addresses.push(socket.url());
    });
    return addresses;
}

async function signIn(page: Page): Promise<void> {
    await page.addInitScript(() => {
        localStorage.setItem(
            'auth.session',
            JSON.stringify({
                clientId: 'user',
                sessionId: 'session',
                username: 'user',
                accessToken: 'session-token',
                expiresAtEpochMs: 4_000_000_000_000
            })
        );
    });
}

async function openLink(page: Page, path: string, address: Readonly<Record<string, string>>): Promise<void> {
    await page.goto(`${path}&${new URLSearchParams(address)}`);
}

function toNotice(page: Page, setting: string) {
    return page.getByRole('alert').filter({ hasText: `does not use the ${setting} of its link` });
}

test.describe('an address in a link', () => {
    test('uses the page\'s own address in the Advanced Recipes tab', async ({ page, baseURL }) => {
        const addresses = await recordAddresses(page, baseURL!);
        await signIn(page);

        await openLink(page, ADVANCED, { ...FOREIGN_API, ...FOREIGN_CONTROL });

        await expect.poll(() => addresses.some((address) => address.endsWith('/api/config'))).toBe(true);
        await expect.poll(() => addresses.some((address) => new URL(address).pathname === '/runs')).toBe(true);
        expect(addresses.filter((address) => address.includes('foreign.test'))).toEqual([]);
        await expect(toNotice(page, 'apiBaseUrl')).toBeVisible();
        await expect(toNotice(page, 'controlUrl')).toBeVisible();
    });

    test('uses the page\'s own address in the Recipe Console', async ({ page, baseURL }) => {
        const addresses = await recordAddresses(page, baseURL!);
        await signIn(page);
        await openLink(page, CONSOLE, FOREIGN_API);
        await page.getByRole('button', { name: /settings/i }).first().click();

        await page.getByRole('button', { name: /log ?out/i }).first().click();

        await expect.poll(() => addresses.some((address) => address.includes('/api/auth/logout'))).toBe(true);
        expect(addresses.filter((address) => address.includes('foreign.test'))).toEqual([]);
    });

    test('starts no agent for another address', async ({ page, baseURL }) => {
        const addresses = await recordAddresses(page, baseURL!);
        await signIn(page);

        await openLink(page, AGENT, FOREIGN_CONTROL);

        await expect(page.getByText('The agent launch cannot be read').first()).toBeVisible();
        expect(addresses.filter((address) => address.startsWith('ws'))).toEqual([]);
    });

    test('uses the page\'s own address in the sign-in form', async ({ page, baseURL }) => {
        const addresses = await recordAddresses(page, baseURL!);
        await openLink(page, '/?provider=browser-rallar', FOREIGN_API);
        await page.getByLabel(/username/i).first().fill('user');
        await page.getByLabel(/password/i).first().fill('typed-password');

        await page.getByRole('button', { name: 'Sign in' }).click();

        await expect.poll(() => addresses.some((address) => address.includes('/api/auth/login'))).toBe(true);
        expect(addresses.filter((address) => address.includes('foreign.test'))).toEqual([]);
    });
});
