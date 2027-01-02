import { expect, type APIRequestContext } from '@playwright/test';

export async function register(request: APIRequestContext, api: string) {
    const credentials = { username: 'cup-' + crypto.randomUUID().slice(0, 8), password: crypto.randomUUID() };
    const response = await request.post(api + '/api/auth/register/requests/' + crypto.randomUUID(), {
        data: credentials
    });
    expect(response.status()).toBe(201);
    return credentials;
}
