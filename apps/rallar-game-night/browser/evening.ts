import { expect, type Page } from '@playwright/test';

export async function host(page: Page) {
    await page.goto('/');
    await page.getByLabel('Display name').fill('Alex');
    await page.getByRole('button', { name: 'Host Game Night' }).click();
}

export async function join(page: Page, invitation: string, name: string) {
    await page.goto(invitation);
    await page.getByLabel('Display name').fill(name);
    await page.getByRole('button', { name: 'Join Game Night' }).click();
    await expect(page.getByText('You joined as a guest.')).toBeVisible();
    expect(new URL(page.url()).hash).toBe('');
}

export async function takeSeat(page: Page, activity: string) {
    await page.getByRole('button', { name: 'Play ' + activity }).click();
    await page.getByRole('button', { name: 'Take seat' }).click();
    await expect(page.getByRole('button', { name: 'Open ' + activity })).toBeEnabled();
}

export async function playCheckers(page: Page, guest: Page) {
    for (const player of [page, guest]) {
        await player.getByRole('button', { name: 'Open Checkers' }).click();
        await expect(player.getByRole('link', { name: 'Return to Game Night' })).toBeVisible();
        expect(new URL(player.url()).hash).toBe('');
        expect(new URL(player.url()).origin).toBe('http://127.0.0.1:5281');
        expect(new URL(player.url()).pathname).toBe('/checkers-court');
    }
    await Promise.race([page, guest].map((player) => player.getByText('Your turn', { exact: true }).waitFor()));
    const [winner, loser] = await page.getByText('Your turn', { exact: true }).isVisible()
        ? [page, guest]
        : [guest, page];
    await winner.getByRole('button', { name: /^c3 / }).click();
    await winner.getByRole('button', { name: /^d4 / }).click();
    await expect(loser.getByText('Your turn', { exact: true })).toBeVisible();
    await loser.getByRole('button', { name: 'Resign', exact: true }).click();
    await loser.getByRole('button', { name: 'Confirm resignation' }).click();
    await expect(winner.getByText('You won')).toBeVisible();
    for (const player of [winner, loser]) {
        await player.getByRole('link', { name: 'Return to Game Night' }).click();
        await expect(player.getByText('2 of 2 seats taken')).toBeVisible();
        expect(new URL(player.url()).origin).toBe('http://127.0.0.1:5481');
    }
    return { winner, loser };
}
