import { expect, test } from '@playwright/test';

import { button, picture, place } from './studio-controls.ts';

test('preview performers before connecting or sending anything', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    await page.context().setOffline(true);
    for (const action of ['Worlds', 'Together', 'Host']) {
        await button(page, action).click();
    }
    const invitation = page.getByLabel('Invitation preset');
    await invitation.selectOption('Build together');
    await button(page, 'Back').click();
    await button(page, 'Put on a show').click();
    const trout = page.getByRole('button', { name: /Creation 1 ·/ }).first();
    await trout.click();
    await picture(page, 'performers');
    await button(page, 'Preview stage').click();
    await expect(page.getByText('Star', { exact: true })).toBeVisible();
    await expect.soft(invitation).toHaveValue('View only', { timeout: 1500 });
    await picture(page, 'stage');
    await button(page, 'Back').click();
    await expect(trout).toHaveAttribute('aria-pressed', 'true', { timeout: 3000 });
    await button(page, 'Preview stage').click();
    await invitation.selectOption('Play together');
    await button(page, 'Back').click();
    await button(page, 'Back').click();
    await button(page, 'Host').click();
    await expect(invitation).toHaveValue('View only');
    await button(page, 'Back').click();
    await button(page, 'Put on a show').click();
    await expect(trout).toHaveAttribute('aria-pressed', 'false');
    await expect(button(page, 'Preview stage')).toBeDisabled();
    await trout.click();
    await button(page, 'Preview stage').click();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Saved')).toBeVisible();
});
