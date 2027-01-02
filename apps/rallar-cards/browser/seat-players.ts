import { expect, type Page } from '@playwright/test';

/** Hosts a room, lets the guests in by the private link and returns the watch link. */
export async function seatPlayers(host: Page, guests: readonly Page[]): Promise<string> {
    await host.goto('/');
    await expect(host.getByText(/Host with a temporary account/)).toBeVisible({ timeout: 20000 });
    await expect(host.locator('input[type="password"]')).toHaveCount(0);
    await host.getByRole('button', { name: 'Host Hearts' }).click();
    await host.getByText('Invite players').click();
    const link = await host.getByLabel('Private link').inputValue();
    await host.getByText('Invite one watcher').click();
    const watchLink = await host.getByLabel('Watch link').inputValue();
    for (const guest of guests) {
        await expect(host.getByText('Waiting for four players')).toBeVisible();
        await guest.goto(link);
        await guest.getByRole('button', { name: 'Join game' }).click();
        await expect(guest.getByRole('link', { name: 'Exit game' })).toBeVisible();
        await expect(guest.getByText('Connecting…')).toHaveCount(0);
    }
    return watchLink;
}
