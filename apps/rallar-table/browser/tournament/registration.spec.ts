import { expect, test, type Page } from '@playwright/test';

import { admit, copyInvitation, createGameNight } from '../game-night/guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

async function addPlayer(page: Page, name: string) {
    await page.getByLabel('Player without a device').fill(name);
    await page.getByRole('button', { name: 'Add player', exact: true }).click();
    await expect(page.getByLabel('Player without a device')).toHaveValue('');
}

async function openRegistration(page: Page) {
    await createGameNight(page, 2);
    const invitation = await copyInvitation(page);
    await page.getByRole('button', { name: 'Tournament Night' }).click();
    await page.getByLabel('Tournament name').fill('Friday cup');
    await page.getByRole('button', { name: 'Open registration' }).click();
    return invitation;
}

test('a guest with a long lobby name can choose a shorter public tournament name', async ({ browser, page }) => {
    const invitation = await openRegistration(page);
    const phone = await browser.newPage();
    await admit(phone, invitation, 'Anna-Sophia Elizabeth Morgan');
    await phone.getByRole('button', { name: 'Tournament Night' }).click();
    const name = phone.getByLabel('Your tournament name');
    await expect(name).toHaveValue('');
    await expect(phone.getByText(/24 characters/)).toBeVisible();
    const register = phone.getByRole('button', { name: 'Register myself' });
    await expect(register).toBeDisabled();
    await name.fill('Anna');
    await phone.getByRole('checkbox', { name: 'Show my name on the TV and roster' }).check();
    await register.click();
    await expect(phone.getByRole('list', { name: 'Entrants' })).toContainText('Your entry');
    const spectator = await browser.newPage();
    await admit(spectator, invitation, 'Hal');
    await spectator.getByRole('button', { name: 'Tournament Night' }).click();
    await expect(spectator.getByRole('list', { name: 'Entrants' })).toContainText('#1 · Anna');
    await spectator.close();
    await phone.close();
});

test('a host registers namesakes, checks attendance and approves a phone without adding another entrant', async ({ browser, page }) => {
    test.setTimeout(70000);
    const invitation = await openRegistration(page);
    await addPlayer(page, 'Bea');
    await addPlayer(page, 'Bea');
    const roster = page.getByRole('list', { name: 'Entrants' });
    await expect(roster.getByRole('listitem')).toHaveCount(2);
    const first = roster.getByRole('listitem').filter({ hasText: '#1 · Bea' });
    await first.getByRole('button', { name: 'Edit' }).click();
    await first.getByLabel('Player name').fill('Beatrice');
    await first.getByRole('button', { name: 'Save' }).click();
    await expect(first).toContainText('Beatrice');
    await first.getByRole('checkbox', { name: 'Present' }).click();
    await expect(first.getByRole('checkbox', { name: 'Present' })).not.toBeChecked();
    const phone = await browser.newPage();
    await admit(phone, invitation, 'Bea');
    await phone.getByRole('button', { name: 'Tournament Night' }).click();
    const entrants = phone.getByRole('list', { name: 'Entrants' });
    await expect(entrants).toContainText('Player 2');
    await expect(entrants).not.toContainText('Bea');
    await entrants.getByRole('listitem').filter({ hasText: 'Player 2' }).getByRole('button', { name: 'Use this phone' })
        .click();
    await expect(entrants).toContainText('Waiting for approval');
    await expect(entrants).not.toContainText('Bea');
    await expect(phone.getByRole('button', { name: /Register myself|Use this phone/ })).toHaveCount(0);
    await expect(roster.getByRole('button', { name: 'Approve' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Register myself' })).toBeEnabled();
    await first.getByRole('button', { name: 'Use this phone' }).click();
    await expect(first.getByRole('button', { name: 'Approve' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Register myself' })).toBeHidden();
    await first.getByRole('button', { name: 'Reject' }).click();
    await expect(page.getByRole('button', { name: 'Register myself' })).toBeEnabled();
    await roster.getByRole('button', { name: 'Approve' }).click();
    await expect(entrants).toContainText('#2 · Bea');
    await expect(entrants).toContainText('Your entry');
    await expect(roster.getByRole('listitem')).toHaveCount(2);
    await first.getByRole('button', { name: 'Withdraw' }).click();
    await first.getByRole('button', { name: 'Confirm withdrawal' }).click();
    await expect(entrants.getByRole('listitem')).toHaveCount(1);
    await phone.reload();
    await phone.getByRole('button', { name: 'Tournament Night' }).click();
    await expect(entrants).toContainText('#2 · Bea');
    await phone.close();
});
