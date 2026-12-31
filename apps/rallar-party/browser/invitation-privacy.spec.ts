import { expect, test, type Page } from '@playwright/test';

test('removing a watcher closes both invitations even after the host reloads', async ({ page, browser }) => {
    test.setTimeout(90000);
    await page.goto('/');
    await page.getByRole('button', { name: 'Host Trivia' }).click();
    await page.getByText('Invite players').click({ timeout: 25000 });
    await expect(page.getByText(/Hidden from discovery/)).toBeVisible();
    const playerLink = await page.getByLabel('Private link').inputValue();
    await page.getByText('Invite one watcher').click();
    await expect(page.getByText(/invalidates both links/)).toBeVisible();
    const watchLink = await page.getByLabel('Watch link').inputValue();
    const watcher = await browser.newPage();
    try {
        await pasteInvitation(watcher, watchLink);
        await expect(watcher.getByText(/one read-only spot/)).toBeVisible();
        await watcher.getByRole('button', { name: 'Watch' }).click();
        await expect(watcher.getByText('Players (1)')).toBeVisible({ timeout: 15000 });
        await page.getByRole('button', { name: 'Remove watcher' }).click();
        await expect(page.getByText('Watcher removed.')).toBeVisible({ timeout: 10000 });
        await expect(watcher.getByText(/Checking your seat/)).toBeVisible({ timeout: 10000 });
    }
    finally {
        await watcher.close();
    }

    for (const link of [watchLink, playerLink]) {
        const visitor = await browser.newPage();
        try {
            await pasteInvitation(visitor, link);
            await visitor.getByRole('button', { name: link === watchLink ? 'Watch' : 'Join game' }).click();
            await expect(visitor.getByRole('alert')).toContainText('Could not enter', { timeout: 10000 });
        }
        finally {
            await visitor.close();
        }
    }

    await expect(page.getByText('Invite players')).toHaveCount(0);
    await expect(page.getByText('Invite one watcher')).toHaveCount(0);
    await page.reload();
    await expect(page.getByText('Invitations unavailable.')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Players (1)')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Invite players')).toHaveCount(0);
    await expect(page.getByText('Invite one watcher')).toHaveCount(0);
});

async function pasteInvitation(page: Page, link: string) {
    await page.goto('/');
    // A navigation or fill action would record the full invitation in failure logs.
    await page.getByLabel('Private invitation').evaluate((field, value) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (!setter || !(field instanceof HTMLInputElement)) {
            throw new Error('Could not paste invitation.');
        }
        setter.call(field, value);
        field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
    }, link);
}
