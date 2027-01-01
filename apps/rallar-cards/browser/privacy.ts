import { expect, type Page, type Route } from '@playwright/test';

export async function revokeWatcher(host: Page, watcher: Page) {
    // The page also polls the publication settings below the same room path.
    const hostView = await host.waitForResponse((response) =>
        response.url().includes('/api/games/') && !response.url().endsWith('/publication') && response.ok()
    );
    const pending = Promise.withResolvers<Route>();
    await watcher.route(hostView.url(), (route) => pending.resolve(route), { times: 1 });
    const route = await pending.promise;
    const principal = await route.request().headerValue('x-client-id');
    expect(principal).toBeTruthy();
    const [app, workspace, room] = new URL(hostView.url()).pathname.split('/').slice(-3);
    const path = '/api/state/apps/' + app + '/workspaces/' + workspace + '/groups/' + room + '/members/' + principal +
        '/remove/requests/' + crypto.randomUUID();
    const removed = await host.request.post(path, { headers: hostView.request().headers(), data: {} });
    expect(removed.status()).toBe(200);
    const denied = await route.fetch();
    expect(denied.status()).toBe(403);
    expect(await denied.json()).not.toHaveProperty('view');
    await route.fulfill({ response: denied });
    await expect(watcher.getByText('Checking your seat', { exact: false })).toBeVisible();
    await expect(watcher.getByText('Last trick')).toHaveCount(0);
}

export async function replaceGuest(page: Page) {
    const hand = page.getByRole('group', { name: 'Your hand' });
    await expect(hand).toBeVisible();
    await page.getByRole('link', { name: 'Exit game' }).click();
    await page.getByRole('button', { name: 'Host Hearts' }).click();
    await expect(page.getByText('Invite players')).toBeVisible();
    await expect(hand).toHaveCount(0);
    await page.goBack();
    await expect(page.getByRole('button', { name: 'Host Hearts' })).toBeVisible();
    await expect(hand).toHaveCount(0);
}
