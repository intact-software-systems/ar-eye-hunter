import { expect, type Page } from '@playwright/test';

export async function createGameNight(page: Page) {
    await page.goto('/');
    const host = page.getByRole('button', { name: 'Host Game Night' });
    await expect(host).toBeVisible();
    await host.click();
    await page.getByLabel('Display name').fill('Alex');
    await page.getByRole('button', { name: /^Create/ }).click();
}

export async function copyInvitation(page: Page) {
    await page.evaluate(() => {
        let copied = '';
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                writeText: async (text: string) => {
                    copied = text;
                },
                readText: async () => copied
            }
        });
    });
    await page.getByRole('button', { name: 'Copy link' }).click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    const url = new URL(link);
    expect(url.origin === new URL(page.url()).origin && url.pathname === '/' && url.search === '').toBe(true);
    expect(url.hash.startsWith('#rallar-event?')).toBe(true);
    const fields = new URLSearchParams(url.hash.split('?')[1]);
    expect(fields.size === 4 && ['applicationId', 'groupId', 'invite', 'workspaceId'].every((key) => fields.has(key)))
        .toBe(true);
    return link;
}

export async function openInvitation(page: Page, link: string) {
    await page.goto('about:blank');
    await page.evaluate((invitation) => location.replace(invitation), link);
    await expect(page.getByRole('main')).toBeVisible();
    expect(new URL(page.url()).hash === '').toBe(true);
}

export async function join(page: Page, name: string) {
    await page.getByLabel('Display name').fill(name);
    await expect(page.getByLabel('Password')).toBeHidden();
    await page.getByRole('button', { name: 'Join', exact: true }).click();
}

export async function expectVisitor(page: Page) {
    await expect(page.getByRole('heading', { name: 'Game Night lobby' })).toBeVisible();
    await expect(page.getByText(/Table 1.*Checkers/)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Participants' })).toBeHidden();
    await expect(page.getByRole('button', { name: /Close Game Night|Release|Transfer host|Remove / })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Back to library' })).toBeVisible();
}
