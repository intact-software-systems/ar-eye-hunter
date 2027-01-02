import { expect, type Page } from '@playwright/test';

/** Without accounts: a guest hosts the table and another one takes the seat. */
export async function openPrivateLobby(host: Page, title: RegExp, count = 2) {
    await host.goto('/');
    await host.getByRole('button', { name: title }).click();
    await host.getByRole('button', { name: 'Friend' }).click();
    if (count > 2) {
        await host.getByRole('button', { name: count + ' players' }).click();
    }
    await host.getByRole('button', { name: 'Host private table' }).click();
    await host.getByText('Invite players').click({ timeout: 30000 });
    return host.getByLabel('Private link').inputValue();
}

export async function takePrivateSeat(guest: Page, invitation: string, open = 1) {
    await guest.goto(invitation);
    await expect(guest.getByText('Open seats: ' + open)).toBeVisible({ timeout: 15000 });
    await guest.getByRole('button', { name: 'Join private table' }).click();
    await expect(guest.getByRole('button', { name: 'Ready' })).toBeEnabled({ timeout: 30000 });
}
