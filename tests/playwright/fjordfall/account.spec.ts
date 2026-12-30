import { expect, test, type Page } from '@playwright/test';

import { button } from './studio-controls.ts';

const missing = 'A new account needs an invitation code. Ask the person who invited you.';
const refused = 'This invitation code does not work. Check it, or ask for the current one.';

// In WebKit the offline worker's requests pass by the answers of this file.
test.use({ serviceWorkers: 'block' });

/** Answers as a server that makes accounts by invitation, and returns the codes it received. */
async function refuseNewAccounts(page: Page) {
    const sent: string[] = [];
    await page.route('**/api/auth/register/**', (route) => {
        const { invitationCode } = route.request().postDataJSON();
        sent.push(invitationCode);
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
    return sent;
}

async function openRoomForm(page: Page, choice: 'Host' | 'Join') {
    await button(page, 'Worlds').click();
    await button(page, 'Together').click();
    await button(page, choice).click();
    await page.getByLabel('Create account').check();
    await page.getByLabel('Username').fill('ada');
    await page.getByLabel('Password').fill('a-password-1');
}

test('a refused new account keeps the room form as it was filled in and asks for the code', async ({ page }) => {
    const sent = await refuseNewAccounts(page);
    await page.goto('/#studio');
    await openRoomForm(page, 'Join');
    await page.getByLabel('Room code').fill('cove');
    const code = page.getByLabel('Invitation code');
    await expect(code).toHaveCount(0);
    await button(page, 'Join room').click();
    const form = page.getByRole('dialog').locator('form');
    await expect(form.getByRole('alert')).toHaveText(missing);
    await expect(form.getByRole('alert')).toBeInViewport({ ratio: 1 });
    await code.fill('wrong-code-2027');
    await button(page, 'Join room').click();
    await expect(form.getByRole('alert')).toHaveText(refused);
    await expect(code).toHaveValue('wrong-code-2027');
    await expect(page.getByLabel('Room code')).toHaveValue('cove');
    await expect(page.getByLabel('Create account')).toBeChecked();
    await expect(page.getByLabel('Username')).toHaveValue('ada');
    await expect(page.getByLabel('Password')).toHaveValue('a-password-1');
    expect(sent).toEqual(['', 'wrong-code-2027']);
});

test('a refused host keeps the chosen capacity, invitation and canvas', async ({ page }) => {
    await refuseNewAccounts(page);
    await page.goto('/#studio');
    await openRoomForm(page, 'Host');
    await page.getByLabel('Invitation preset').selectOption('Build together');
    await page.getByLabel('Room capacity').fill('7');
    await page.getByLabel('Include my drawing canvas').check();
    await button(page, 'Share copy').click();
    await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(missing);
    await expect(page.getByLabel('Invitation preset')).toHaveValue('Build together');
    await expect(page.getByLabel('Room capacity')).toHaveValue('7');
    await expect(page.getByLabel('Include my drawing canvas')).toBeChecked();
});

test('a refused library account keeps its form and an invitation link fills the code in', async ({ page }) => {
    const sent = await refuseNewAccounts(page);
    await page.goto('/#account-code=summer-party-2027&studio');
    await button(page, 'Worlds').click();
    expect(page.url()).not.toContain('summer-party-2027');
    await page.getByText('My library', { exact: true }).click();
    await button(page, 'Library account').click();
    await page.getByLabel('Account username').fill('ada');
    await page.getByLabel('Account password').fill('a-password-1');
    await expect(page.getByLabel('Invitation code')).toHaveCount(0);
    await page.getByLabel('New account').check();
    await expect(page.getByLabel('Invitation code')).toHaveValue('summer-party-2027');
    await button(page, 'Sign in').click();
    await expect(page.getByRole('alert').filter({ hasText: refused })).toBeVisible();
    await expect(page.getByLabel('Account username')).toHaveValue('ada');
    await expect(page.getByLabel('New account')).toBeChecked();
    await expect(page.getByLabel('Invitation code')).toHaveValue('summer-party-2027');
    expect(sent).toEqual(['summer-party-2027']);
});
