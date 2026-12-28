import { expect, test } from '@playwright/test';

test('choose by keyboard, lock a private answer, review it, then start over', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    const confirm = page.getByRole('button', { name: 'Confirm answer' });
    await expect(confirm).toBeDisabled();
    await page.getByRole('radio', { name: 'A Mars' }).click();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('radio', { name: 'B Venus' })).toBeChecked();
    await expect(confirm).toBeInViewport();
    await confirm.click();
    await expect(page.getByRole('status')).toHaveText('Locked in · B Venus');
    await expect(page.getByRole('radio', { name: 'A Mars' })).toBeDisabled();
    await page.getByRole('button', { name: 'Show reveal' }).click();
    await expect(page.getByText('Your answer · B Venus')).toBeVisible();
    await expect(page.getByText('Correct answer · C Jupiter')).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(confirm).toBeDisabled();
    await page.getByRole('button', { name: 'Show reveal' }).click();
    await expect(page.getByText('No answer')).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
});

test('the shared screen has no selections, personal result or answer controls', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');
    await page.getByRole('radio', { name: 'C Jupiter' }).click();
    await page.getByRole('button', { name: 'Confirm answer' }).click();
    await page.getByRole('button', { name: 'Shared screen' }).click();
    const screen = page.getByRole('main');
    await expect(screen.getByRole('radio')).toHaveCount(0);
    await expect(screen.getByRole('button')).toHaveCount(0);
    await expect(screen.getByRole('listitem')).toHaveCount(4);
    await expect(screen.getByText(/Locked in|Correct answer/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Show reveal' }).click();
    await expect(screen.getByText('Correct answer · C Jupiter')).toBeVisible();
    await expect(screen.getByText(/Your answer/)).toHaveCount(0);
    await expect(screen.getByRole('listitem')).toHaveCount(6);
    await expect(screen.getByRole('listitem').last()).toBeInViewport();
});

test('the preview server refuses the private pack', async ({ request }) => {
    const response = await request.get('/server/pilot-pack.ts');
    expect([403, 404]).toContain(response.status());
});
