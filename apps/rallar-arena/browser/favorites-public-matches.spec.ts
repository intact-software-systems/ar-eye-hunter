import { expect, test } from '@playwright/test';

import { register, signIn } from './register.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });

test('each active account and the guest keep their own browser favorites', async ({ page, request }) => {
    test.setTimeout(90000);
    const cards = 'http://127.0.0.1:5381';
    const first = await register(request, cards);
    const second = await register(request, cards);
    const third = await register(request, 'http://127.0.0.1:5282');
    await page.goto('/');
    const hearts = page.getByRole('region', { name: 'Hearts matches' });
    const trivia = page.getByRole('region', { name: 'Trivia matches' });
    const guestChoice = page.getByRole('button', { name: 'Favorite Checkers' });
    const firstChoice = page.getByRole('button', { name: 'Favorite Hearts' });
    const secondChoice = page.getByRole('button', { name: 'Favorite Trivia' });
    await guestChoice.click();
    await expect(guestChoice).toHaveAttribute('aria-pressed', 'true');

    await signIn(hearts, first);
    await expect(guestChoice).toBeEnabled();
    await expect(guestChoice).toHaveAttribute('aria-pressed', 'false');
    await firstChoice.click();
    await expect(firstChoice).toHaveAttribute('aria-pressed', 'true');
    await hearts.getByRole('button', { name: 'Sign out' }).click();
    await expect(guestChoice).toHaveAttribute('aria-pressed', 'true');
    await expect(firstChoice).toHaveAttribute('aria-pressed', 'false');

    await signIn(hearts, second);
    await expect(firstChoice).toBeEnabled();
    await expect(firstChoice).toHaveAttribute('aria-pressed', 'false');
    await secondChoice.click();
    await expect(secondChoice).toHaveAttribute('aria-pressed', 'true');
    await signIn(trivia, third);
    await expect(secondChoice).toBeEnabled();
    await expect(secondChoice).toHaveAttribute('aria-pressed', 'false');
    await trivia.getByRole('button', { name: 'Sign out' }).click();
    await expect(secondChoice).toHaveAttribute('aria-pressed', 'true');

    await page.reload();
    await expect(guestChoice).toHaveAttribute('aria-pressed', 'true');
    await signIn(hearts, first);
    await expect(firstChoice).toHaveAttribute('aria-pressed', 'true');
    await expect(secondChoice).toHaveAttribute('aria-pressed', 'false');
    await expect(hearts.getByText('No public matches.')).toBeVisible();

    await signIn(trivia, third);
    await expect(trivia.getByText('No public matches.')).toBeVisible();
    await secondChoice.click();
    await expect(secondChoice).toHaveAttribute('aria-pressed', 'true');
    await page.route(
        '**/rallar-party/api/games/rallar-party/default/publications',
        (route) => route.fulfill({ status: 401 })
    );
    await expect(trivia.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(hearts.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await expect(firstChoice).toHaveAttribute('aria-pressed', 'true');
    await expect(secondChoice).toHaveAttribute('aria-pressed', 'false');
    await page.route(
        '**/rallar-cards/api/games/rallar-cards/default/publications',
        (route) => route.fulfill({ status: 401 })
    );
    await expect(hearts.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(guestChoice).toHaveAttribute('aria-pressed', 'true');
    await expect(firstChoice).toHaveAttribute('aria-pressed', 'false');
});
