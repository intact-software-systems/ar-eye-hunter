import { expect, test } from '@playwright/test';

test('signed-out discovery offers Hearts, Trivia and Beacon Dash without a launch or live source', async ({ page }) => {
    const requests: string[] = [];
    page.on('websocket', (socket) => requests.push(socket.url()));
    page.on('request', (request) => {
        if (['xhr', 'fetch'].includes(request.resourceType())) {
            requests.push(request.url());
        }
    });

    await page.goto('/?source=rallar-cards&game=private-room');
    const search = page.getByRole('searchbox');
    const result = page.getByRole('article');
    await search.fill('hearts');
    await expect(result).toHaveCount(1);
    await expect(result.getByRole('heading')).toHaveText('Hearts');
    await expect(result).toContainText('Maximum 4 players');
    await expect(result).toContainText('lowest score');
    await expect(result.getByRole('link')).toHaveCount(0);
    await expect(page).toHaveURL('/?q=hearts');

    await search.fill('party');
    await expect(result).toHaveCount(2);
    await search.fill('beacon');
    await expect(result.getByRole('heading')).toHaveText('Beacon Dash');
    await result.getByRole('button', { name: 'Favorite Beacon Dash' }).click();
    await expect(result.getByRole('button', { name: 'Favorite Beacon Dash' })).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(result.getByRole('button', { name: 'Favorite Beacon Dash' })).toHaveAttribute('aria-pressed', 'true');
    await search.fill('trivia');
    await expect(result).toHaveCount(1);
    await expect(result.getByRole('heading')).toHaveText('Trivia');
    await expect(result).toContainText('Maximum 6 players');
    await expect(result).toContainText('correct answer');
    await expect(result.getByRole('link')).toHaveCount(0);
    await expect(page.getByText('private-room')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(requests).toEqual([]);
});
