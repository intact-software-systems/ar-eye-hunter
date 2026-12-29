import { expect, test } from '@playwright/test';

test('public entry ignores caller-supplied return targets and cannot redeem a court', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (request) => {
        if (new URL(request.url()).pathname.startsWith('/api/')) {
            requests.push(request.method());
        }
    });
    await page.goto('/?returnUrl=https://other.example/&code=' + 'a'.repeat(64));
    await expect(page.getByRole('button', { name: 'Host Hearts' })).toBeVisible();
    await expect(page.getByText('Return to Game Night')).toHaveCount(0);
    await page.goto('/#rallar-court?code=invalid&returnUrl=https://other.example');
    await expect(page.getByRole('alert')).toContainText('invalid');
    expect(new URL(page.url()).hash).toBe('');
    expect(requests).toEqual([]);
});
