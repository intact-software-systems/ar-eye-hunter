import type { Page } from '@playwright/test';

import type { Account } from '../players.ts';

export const waitsForFriend = 'Waiting for your friend. The game starts when you are both here.';

export const continueButton = (page: Page) => page.getByRole('button', { name: 'Continue Checkers' });

export async function signIn(page: Page, { name, password }: Account) {
    await page.getByLabel('Username').fill(name);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
