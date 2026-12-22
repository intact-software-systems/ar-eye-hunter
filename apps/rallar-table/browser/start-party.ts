import { expect, type Browser, type Page } from '@playwright/test';
import { createInvitation, readInvitationQr, register } from './players.ts';

export async function startParty(
    browser: Browser,
    title: RegExp,
    options: number | { readonly watch: (page: Page, seat: number) => void; }
) {
    const host = await browser.newPage();
    const count = typeof options === 'number' ? options : 2;
    if (typeof options !== 'number') {
        options.watch(host, 0);
    }
    const { link, code } = await createInvitation(host, title, { count });
    const pages = [host];
    await host.getByRole('button', { name: 'Ready' }).click();
    await expect(host.getByText(/Waiting for players/)).toBeVisible();
    const qr = host.getByRole('img', { name: 'Table invitation QR code' });
    await expect(qr).toBeVisible();
    await expect(host.getByLabel('Join code')).toBeHidden();
    expect(await readInvitationQr(host) === link, 'Ready preserves the same invitation').toBe(true);
    for (let index = 1; index < count; index++) {
        const guest = await browser.newPage();
        if (typeof options !== 'number') {
            options.watch(guest, index);
        }
        pages.push(guest);
        await guest.goto(link);
        await register(guest);
        await guest.getByLabel('Join code').fill(code);
        await guest.getByRole('button', { name: 'Join table' }).click();
        await expect(host.getByText(new RegExp(index + ' of ' + count + ' ready'))).toBeVisible();
        await expect(qr).toBeVisible();
        await guest.getByRole('button', { name: 'Ready' }).click();
    }
    await expect(host.getByText('Your turn', { exact: true })).toBeVisible();
    await expect(qr).toBeHidden();
    return pages;
}
