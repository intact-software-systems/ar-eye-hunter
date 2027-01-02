import { expect, test } from '@playwright/test';

import { triviaOrigin } from './private-games.ts';
import { register, signIn } from './register.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });

test('each active account and the guest keep their own browser favorites', async ({ page, request }) => {
    test.setTimeout(90000);
    const first = await register(request, triviaOrigin);
    const second = await register(request, triviaOrigin);
    await page.goto('/');
    const trivia = page.getByRole('region', { name: 'Trivia matches' });
    const guestChoice = page.getByRole('button', { name: 'Favorite Checkers' });
    const firstChoice = page.getByRole('button', { name: 'Favorite Hearts' });
    const secondChoice = page.getByRole('button', { name: 'Favorite Trivia' });
    await guestChoice.click();
    await expect(guestChoice).toHaveAttribute('aria-pressed', 'true');

    await signIn(trivia, first);
    await expect(guestChoice).toBeEnabled();
    await expect(guestChoice).toHaveAttribute('aria-pressed', 'false');
    await firstChoice.click();
    await expect(firstChoice).toHaveAttribute('aria-pressed', 'true');
    await trivia.getByRole('button', { name: 'Sign out' }).click();
    await expect(guestChoice).toHaveAttribute('aria-pressed', 'true');
    await expect(firstChoice).toHaveAttribute('aria-pressed', 'false');

    await signIn(trivia, second);
    await expect(firstChoice).toBeEnabled();
    await expect(firstChoice).toHaveAttribute('aria-pressed', 'false');
    await secondChoice.click();
    await expect(secondChoice).toHaveAttribute('aria-pressed', 'true');

    await page.reload();
    await expect(guestChoice).toHaveAttribute('aria-pressed', 'true');
    await signIn(trivia, first);
    await expect(firstChoice).toHaveAttribute('aria-pressed', 'true');
    await expect(secondChoice).toHaveAttribute('aria-pressed', 'false');
    await expect(trivia.getByText('No public matches.')).toBeVisible();

    await page.route(
        '**/rallar-party/api/games/rallar-party/default/publications',
        (route) => route.fulfill({ status: 401 })
    );
    await expect(trivia.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(guestChoice).toHaveAttribute('aria-pressed', 'true');
    await expect(firstChoice).toHaveAttribute('aria-pressed', 'false');
});
