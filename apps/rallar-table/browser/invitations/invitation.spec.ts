import { expect, test } from '@playwright/test';

import { checkersTitle, createInvitation, register } from '../players.ts';

test('a host opening index.html shares the canonical app path', async ({ page }) => {
    const { link } = await createInvitation(page, checkersTitle, { path: '/index.html' });
    expect(new URL(link).pathname).toBe('/');
});

test('the invitation and errors follow the current link across sign-in and edits', async ({ page }) => {
    const room = '#rallar-room?applicationId=rallar-table&workspaceId=default&groupId=abc&participation=player';
    await page.goto('/?game=checkers' + room);
    await expect(page.getByText('Invitation to Checkers')).toBeVisible();
    await register(page);
    const input = page.getByLabel('Table link');
    const link = new URL(await input.inputValue());
    link.searchParams.set('game', 'unknown');
    await input.fill(link.href);
    await expect(page.getByText('Invitation to Checkers')).toBeHidden();
    await expect(page.getByRole('alert')).toContainText('Invalid invitation');
    await page.getByLabel('Join code').fill('invalid');
    await page.getByRole('button', { name: 'Join table' }).click();
    link.searchParams.set('game', 'reversi');
    await input.fill(link.href);
    await expect(page.getByRole('alert')).toBeHidden();
    await expect(page.getByText('Invitation to Reversi')).toBeVisible();
    await input.clear();
    await expect(page.getByText('Invitation to Reversi')).toBeHidden();
    await expect(page.getByRole('alert')).toBeHidden();
});
