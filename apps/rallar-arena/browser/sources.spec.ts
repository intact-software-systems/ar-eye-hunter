import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { requireRecord, requireString } from '../../../packages/shared/api/exact-object-decoding.ts';

const relic = 'http://127.0.0.1:5175';
const eye = 'http://127.0.0.1:8080';
const tournamentId = 'cup-' + crypto.randomUUID();

async function register(request: APIRequestContext, api: string) {
    const credentials = { username: 'cup-' + crypto.randomUUID().slice(0, 8), password: crypto.randomUUID() };
    const response = await request.post(api + '/api/auth/register/requests/' + crypto.randomUUID(), {
        data: credentials
    });
    expect(response.status()).toBe(201);
    return credentials;
}

async function createCup(request: APIRequestContext, api: string, title: string) {
    const host = await register(request, api);
    const login = await request.post(api + '/api/auth/login/requests/' + crypto.randomUUID(), { data: host });
    expect(login.ok()).toBe(true);
    const session = requireRecord(await login.json(), 'Host');
    requireString(session.accessToken, 'Host credential');
    requireString(session.clientId, 'Host client');
    const headers = { authorization: 'Bearer ' + session.accessToken, 'x-client-id': session.clientId };
    const scope = api === eye ? 'ar-eye-hunter' : 'rallar-server';
    const path = api + '/api/tournaments/apps/' + scope + '/workspaces/default/tournaments/' + tournamentId;
    async function change(data: { type: 'create'; title: string; } | { type: 'publish' | 'unlist'; }) {
        const response = await request.post(path + '/requests/' + crypto.randomUUID(), { headers, data });
        expect(response.status()).toBe(200);
        expect((await response.json()).status).toBe('applied');
    }
    await change({ type: 'create', title });
    return change;
}

async function signIn(page: Page, api: string, game: string) {
    const account = await register(page.request, api);
    await page.getByLabel('Username').fill(account.username);
    await page.getByLabel('Password').fill(account.password);
    await page.getByRole('button', { name: 'Sign in to ' + game }).click();
}

test('same-ID cups stay with their own accounts, scopes and destinations when one server goes offline', async ({ page, request }) => {
    test.setTimeout(120000);
    const relicCup = await createCup(request, relic, 'Relic cup');
    const eyeCup = await createCup(request, eye, 'Eye cup');
    await relicCup({ type: 'publish' });
    await page.goto('http://127.0.0.1:5384/');
    await page.getByRole('region', { name: 'Relic Hunters tournaments' }).getByRole('button', {
        name: 'Browse tournaments'
    }).click();
    await signIn(page, relic, 'Relic Hunters');
    const first = page.getByRole('article', { name: 'Relic cup' });
    await expect(first.getByRole('link')).toHaveAttribute(
        'href',
        relic + '/#rallar-tournament?applicationId=rallar-server&workspaceId=default&tournamentId=' + tournamentId
    );
    const chooseEye = page.getByRole('region', { name: 'AR Eye Hunter tournaments' }).getByRole('button', {
        name: 'Browse tournaments'
    });
    await chooseEye.click();
    await expect(first).toHaveCount(0);
    await signIn(page, eye, 'AR Eye Hunter');
    await expect(page.getByText(/No published tournaments/)).toBeVisible();
    const response = page.waitForResponse(async (result) =>
        result.url().startsWith(eye + '/api/tournaments/apps/ar-eye-hunter/workspaces/default/catalog?view=showcase') &&
        result.ok() && (await result.text()).includes('Eye cup')
    );
    await eyeCup({ type: 'publish' });
    const second = page.getByRole('article', { name: 'Eye cup' });
    await expect(second.getByRole('link')).toHaveAttribute(
        'href',
        'http://127.0.0.1:5186/#rallar-tournament?applicationId=ar-eye-hunter&workspaceId=default&tournamentId=' +
            tournamentId
    );
    expect(JSON.stringify((await (await response).json()).entries)).not.toMatch(
        /principal|entrant|session|roomRef|attemptId/i
    );
    await page.route(eye + '/api/tournaments/**', (route) => route.abort());
    await page.getByRole('button', { name: 'Refresh tournaments' }).click();
    await expect(page.getByRole('alert')).toContainText('verify the published tournaments');
    await expect(second).toHaveCount(0);
    await page.getByRole('region', { name: 'Relic Hunters tournaments' }).getByRole('button', {
        name: 'Browse tournaments'
    }).click();
    await expect(first).toBeVisible();
    await expect(second).toHaveCount(0);
    await eyeCup({ type: 'unlist' });
    await page.unroute(eye + '/api/tournaments/**');
    await chooseEye.click();
    await expect(page.getByText(/No published tournaments/)).toBeVisible();
    await expect(second).toHaveCount(0);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Sign in to AR Eye Hunter' })).toBeVisible();
    await page.getByRole('region', { name: 'Relic Hunters tournaments' }).getByRole('button', {
        name: 'Browse tournaments'
    }).click();
    await expect(first).toBeVisible();
});
