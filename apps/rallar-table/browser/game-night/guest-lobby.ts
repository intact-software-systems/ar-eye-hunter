import { expect, type Page } from '@playwright/test';

export async function createGameNight(page: Page, tables: 1 | 2 = 1, game: 'checkers' | 'battleship' = 'checkers') {
    await page.goto('/');
    const host = page.getByRole('button', { name: 'Host Game Night' });
    await expect(host).toBeVisible();
    await host.click();
    await page.getByLabel('Display name').fill('Alex');
    const selector = page.getByRole('combobox', { name: 'Game', exact: true });
    await expect(selector).toHaveValue('checkers');
    if (game === 'battleship') {
        await selector.selectOption(game);
    }
    if (tables === 2) {
        const choice = page.getByRole('checkbox', { name: 'Two tables' });
        await expect(choice).toBeVisible();
        await expect(choice).not.toBeChecked();
        await choice.check();
    }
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

export async function expectVisitor(page: Page, game: 'Checkers' | 'Battleship' = 'Checkers') {
    await expect(page.getByRole('heading', { name: 'Game Night lobby' })).toBeVisible();
    await expect(page.getByText('Table 1 · ' + game, { exact: true })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Participants' })).toBeHidden();
    await expect(
        page.getByRole('button', { name: /Close Game Night|Copy link|Release|Transfer host|Offer hosting to|Remove / })
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back to library' })).toBeVisible();
}

export async function admit(page: Page, link: string, name: string) {
    await openInvitation(page, link);
    await join(page, name);
    await expectVisitor(page);
}

export async function takeSeat(page: Page) {
    await page.getByRole('button', { name: 'Play next' }).click();
    await page.getByRole('button', { name: 'Take seat' }).click();
}

export async function releaseTable(host: Page) {
    await host.getByRole('button', { name: 'Release table' }).click();
    await host.getByRole('button', { name: 'Confirm release' }).click();
}
