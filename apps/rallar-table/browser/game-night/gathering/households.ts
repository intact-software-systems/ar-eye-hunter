import { expect, type Page } from '@playwright/test';

import { copyInvitation, expectVisitor, openInvitation } from '../guest-lobby.ts';

const nearby = process.env.TABLE_NEARBY !== 'false';

export async function hostParty(page: Page, name: string, address: string) {
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': address });
    await page.goto('/');
    await page.getByRole('button', { name: 'Host party' }).click();
    await page.getByLabel('Party name').fill(name);
    await page.getByRole('button', { name: 'Create party' }).click();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    if (!nearby) {
        await expect(page.getByRole('button', { name: 'Show nearby' })).toBeHidden();
        return;
    }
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
    if (!nearby) {
        await openInvitation(phone, await copyInvitation(host, 'party'));
        await phone.getByRole('button', { name: 'Join party' }).click();
    }
    else {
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
    }
    await expect(phone.getByRole('heading', { name: party, exact: true })).toBeVisible();
}

export function members(page: Page) {
    return page.getByRole('list', { name: 'Party members' }).getByRole('listitem');
}

export async function offerParty(organizer: Page, recipient: Page) {
    await organizer.getByRole('button', { name: 'Invite another party' }).click();
    const link = await organizer.getByLabel('Pairing link').inputValue();
    await openInvitation(recipient, link);
    await recipient.getByRole('button', { name: 'Offer party' }).click();
    const code = await recipient.getByLabel('Matching code').innerText();
    expect(code.trim().length).toBeGreaterThan(0);
    const shown = await organizer.getByLabel('Matching code').innerText();
    expect(shown === code, 'Party leaders must see the same code').toBe(true);
}

export async function pairParties(organizer: Page, recipient: Page) {
    await offerParty(organizer, recipient);
    await organizer.getByRole('button', { name: 'Confirm invitation' }).click();
    await recipient.getByRole('button', { name: 'Accept invitation' }).click();
}

export async function joinGameNight(page: Page, player: string) {
    await page.getByLabel('Player name').fill(player);
    await page.getByRole('button', { name: 'Join Game Night' }).click();
    await expectVisitor(page);
}

export async function resumeParty(page: Page, party: string, size = 3) {
    await page.getByRole('button', { name: 'Back to library' }).click();
    await page.getByRole('button', { name: 'Resume party' }).click();
    await expect(page.getByRole('heading', { name: party, exact: true })).toBeVisible();
    await expect(members(page)).toHaveCount(size);
}
