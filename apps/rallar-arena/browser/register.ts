import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';

export async function register(request: APIRequestContext, api: string) {
    const credentials = { username: 'cup-' + crypto.randomUUID().slice(0, 8), password: crypto.randomUUID() };
    const response = await request.post(api + '/api/auth/register/requests/' + crypto.randomUUID(), {
        data: credentials
    });
    expect(response.status()).toBe(201);
    return credentials;
}

export async function signIn(area: Locator | Page, credentials: Awaited<ReturnType<typeof register>>) {
    await area.getByLabel('Username', { exact: true }).fill(credentials.username);
    await area.getByLabel('Password', { exact: true }).fill(credentials.password);
    await area.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(area.getByRole('button', { name: 'Sign out' })).toBeVisible();
}
