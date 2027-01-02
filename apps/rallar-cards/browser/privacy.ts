import { expect, type Page } from '@playwright/test';

import { reloadForAccess } from './card-players.ts';
import { handButtons } from './hand.ts';

/** The watch link shows the public table and never a hand, also to somebody who asks the API for one. */
export async function checkWatcher(watcher: Page) {
    const table = watcher.getByText(/Hand 1 · Watching/);
    await expect(table).toBeVisible();
    const { url, headers } = await reloadForAccess(watcher);
    await expect(table).toBeVisible();
    await expect(handButtons(watcher)).toHaveCount(0);
    await expect(watcher.getByRole('button', { name: /Deal cards|Next hand|Confirm pass|Play card/ })).toHaveCount(0);
    const list = await watcher.request.get(url, { headers });
    expect(list.status()).toBe(200);
    expect(list.headers()['cache-control']).toContain('no-store');
    expect((await watcher.request.get(url + '/shares/1', { headers })).status()).toBe(403);
    expect((await watcher.request.get(url)).status()).toBe(401);
    const otherRoom = url.replace(/[^/]+\/move-list$/u, 'unrelated/move-list');
    expect((await watcher.request.get(otherRoom, { headers })).status()).toBe(403);
}

/** The host takes the watcher out, whose page then shows no table and whose saved access reads nothing. */
export async function removeWatcher(host: Page, watcher: Page) {
    const { url, headers } = await reloadForAccess(watcher);
    await host.getByText('Invite one watcher').or(host.getByText('Manage watcher')).click();
    await host.getByRole('button', { name: 'Remove watcher' }).click();
    await expect(host.getByText('Watcher removed. Both links are now invalid.')).toBeVisible();
    expect((await watcher.request.get(url, { headers })).status()).toBe(403);
    await watcher.reload();
    await expect(watcher.getByRole('alert')).toContainText('Could not enter');
    await expect(watcher.getByRole('list', { name: 'Hand and total scores' })).toHaveCount(0);
}

/** A page that left its game does not show the hand again through the browser's history. */
export async function leaveAndHost(page: Page) {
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
