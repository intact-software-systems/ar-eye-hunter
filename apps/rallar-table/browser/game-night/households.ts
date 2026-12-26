import { expect, type Page } from '@playwright/test';

export async function hostParty(page: Page, name: string, address: string) {
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': address });
    await page.goto('/');
    await page.getByRole('button', { name: 'Host party' }).click();
    await page.getByLabel('Party name').fill(name);
    await page.getByRole('button', { name: 'Create party' }).click();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await page.getByLabel('Public label').fill(name);
    await page.getByRole('button', { name: 'Show nearby' }).click();
    await expect(page.getByText(/Visible nearby/)).toBeVisible();
}

interface Visitor {
    readonly address: string;
    readonly host: Page;
    readonly phone: Page;
    readonly party: string;
    readonly player: string;
}

export async function visitParty({ host, phone, address, party, player }: Visitor) {
    await phone.setExtraHTTPHeaders({ 'x-forwarded-for': address });
    await phone.goto('/');
    await phone.getByRole('button', { name: 'Find nearby' }).click();
    const choices = phone.locator('.nearby-search ul button');
    await expect(choices).toHaveCount(1);
    await expect(choices).toContainText(party);
    await choices.click();
    await phone.getByLabel('Display name').fill(player);
    await phone.getByRole('button', { name: 'Request to join' }).click();
    const code = await phone.locator('.nearby-search code').innerText();
    await host.getByRole('button', { name: 'Approve ' + player + ' ' + code, exact: true }).click();
    await expect(phone.getByRole('heading', { name: party, exact: true })).toBeVisible();
}

export function members(page: Page) {
    return page.getByRole('list', { name: 'Party members' }).getByRole('listitem');
}
