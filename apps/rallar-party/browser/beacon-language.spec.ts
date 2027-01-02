import { expect, test } from '@playwright/test';

import { pasteInvitation } from './paste-invitation.ts';

test('keeps the same invitation and seat across Norwegian and Japanese controls', async ({ page, browser }) => {
    test.setTimeout(90000);
    await page.goto('/beacon-dash');
    await page.getByLabel('Language').selectOption('nb');
    await page.getByLabel('Løype').selectOption('ja-kana');
    await page.getByRole('button', { name: 'Start Beacon Dash' }).click();
    await page.getByText('Inviter spillere', { exact: true }).click({ timeout: 30000 });
    await expect(page.getByRole('img', { name: 'Skann for å bli med i det private spillet' })).toBeVisible();
    const link = await page.getByLabel('Privat lenke').inputValue();
    await page.getByText('Inviter én tilskuer', { exact: true }).click();
    await expect(page.getByRole('button', { name: 'Fjern tilskuer' })).toBeVisible();
    const guest = await browser.newPage();
    try {
        await guest.goto('/beacon-dash');
        await guest.getByLabel('Language').selectOption('ja');
        await pasteInvitation(guest.getByLabel('招待リンク'), link);
        await expect(guest.getByText(/Beacon Dash.*空席5名/)).toBeVisible({ timeout: 15000 });
        await guest.getByLabel('言語').selectOption('nb');
        await expect(guest.getByText(/Beacon Dash.*5 ledige plasser/)).toBeVisible();
        await guest.getByRole('button', { name: 'Bli med' }).click();
        await expect(guest.getByRole('button', { name: 'Start løpet' })).toBeEnabled({ timeout: 30000 });
        await expect(guest.getByText('Alba')).toBeVisible();
        await expect(guest.getByText('Dawn Du')).toBeVisible();
        await guest.getByLabel('Språk').selectOption('ja');
        await expect(guest.getByRole('button', { name: 'レース開始' })).toBeEnabled();
        await expect(guest.getByRole('link', { name: 'ゲームを退出' })).toBeVisible();
        await expect(guest.getByText('日本語 · かな', { exact: true })).toBeVisible();
    }
    finally {
        await guest.close();
    }
});
