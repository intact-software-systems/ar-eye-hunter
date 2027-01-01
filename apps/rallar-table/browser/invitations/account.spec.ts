import { expect, test } from '@playwright/test';

import { checkersTitle, register } from '../players.ts';

const codeLabel = 'Invitation code, for a new account';

test('a new account asks for the invitation code once the server wants one', async ({ page }) => {
    const sent: string[] = [];
    await page.route('**/api/auth/register/**', (route) => {
        const { invitationCode } = route.request().postDataJSON();
        sent.push(invitationCode);
        if (invitationCode === 'summer-party-2027') {
            return route.continue();
        }
        const code = invitationCode ? 'invitation-code-refused' : 'invitation-code-required';
        return route.fulfill({
            status: 403,
            json: {
                type: 'api-mutation-failure',
                version: 'canonical.v2',
                code,
                status: 403,
                message: 'Forbidden',
                issues: null,
                denial: { code, message: 'Forbidden', details: null },
                retry: null
            }
        });
    });
    await page.goto('/');
    await page.getByRole('button', { name: checkersTitle }).click();
    await page.getByRole('button', { name: 'Friend' }).click();
    await page.getByText('Use a Rallar account').click();
    await page.getByLabel('Username').fill('invited' + Date.now());
    await page.getByLabel('Password').fill('a-password-1');
    await expect(page.getByLabel(codeLabel)).toBeHidden();
    const create = page.getByRole('button', { name: 'Create account' });
    await create.click();
    await expect(page.getByRole('alert')).toHaveText(
        'A new account needs an invitation code. Ask the person who invited you.'
    );
    await page.getByLabel(codeLabel).fill('wrong-code-2027');
    await create.click();
    await expect(page.getByRole('alert')).toContainText('This invitation code does not work.');
    await page.getByLabel(codeLabel).fill('summer-party-2027');
    await create.click();
    await expect(page.getByText(/Signed in as invited/)).toBeVisible({ timeout: 15000 });
    expect(sent).toEqual(['', 'wrong-code-2027', 'summer-party-2027']);
});

test('an invitation link brings the code and leaves the address', async ({ page }) => {
    await page.goto('/#account-code=summer-party-2027');
    await page.getByRole('button', { name: checkersTitle }).click();
    await page.getByRole('button', { name: 'Friend' }).click();
    await expect(page.getByLabel(codeLabel)).toHaveValue('summer-party-2027');
    expect(page.url()).not.toContain('summer-party-2027');
    await register(page);
});
