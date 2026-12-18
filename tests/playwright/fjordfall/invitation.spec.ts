import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('host choices survive a trip to Join and clearing the code cannot host', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Worlds').click();
    await button(page, 'Together').click();
    await expect(page.getByLabel('Password')).toHaveCount(0);
    const host = button(page, 'Host');
    await host.click();
    const preset = page.getByLabel('Invitation preset');
    const capacity = page.getByLabel('Room capacity');
    await expect(preset).toHaveValue('View only');
    await expect(preset.locator('option:checked')).toContainText(/watch.*copy/i, { timeout: 1500 });
    const include = page.getByLabel('Include my drawing canvas');
    await expect(include).not.toBeChecked();
    await expect(page.getByText(/Guests can save an editable copy/)).toBeVisible();
    await include.check();
    await preset.selectOption('Build together');
    await expect(page.getByText(/Friends can edit/)).toBeVisible();
    await expect(capacity).toHaveValue('4');
    await expect(page.getByText(/including you/i)).toBeVisible();
    await expect(page.getByText(/original stays/i)).toBeVisible();
    await preset.selectOption('Play together');
    await expect(page.getByText(/Friends can play and drive/)).toBeVisible();
    await preset.selectOption('View only');
    await expect(page.getByText(/Friends can look around/)).toBeVisible();
    expect((await preset.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await capacity.fill('7');
    await expect(button(page, 'Share copy')).toBeInViewport({ ratio: 1 });
    await picture(page, 'invitation');
    const select = (await preset.boundingBox())!;
    const explanation = (await page.getByText(/New friends start as Spectator/).boundingBox())!;
    expect(explanation.y).toBeGreaterThanOrEqual(select.y + select.height);
    await button(page, 'Back').click();
    await expect(host).toBeFocused();
    const join = button(page, 'Join');
    await join.click();
    const code = page.getByLabel('Room code');
    await expect(page.getByLabel('I have an account')).toBeChecked({ timeout: 1200 });
    await page.getByLabel('Create account').check();
    await expect(page.getByLabel('Password')).toHaveAttribute('autocomplete', 'new-password');
    await page.getByLabel('Username').fill('visitor');
    await page.getByLabel('Password').fill('example');
    await code.fill('sample');
    await expect(button(page, 'Join room')).toBeEnabled();
    await code.clear();
    await expect(button(page, 'Join room')).toBeDisabled();
    await code.fill('   ');
    await code.press('Enter');
    await expect(button(page, 'Join room')).toBeDisabled();
    await expect(preset).toHaveCount(0);
    await expect(include).toHaveCount(0);
    await expect(capacity).toHaveCount(0);
    await expect(button(page, 'Share copy')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(join).toBeFocused();
    await host.click();
    await expect(preset).toHaveValue('View only');
    await expect(include).not.toBeChecked();
    await expect(capacity).toHaveValue('7');
    await page.getByLabel('Password').fill('discard');
    await button(page, 'Close').click();
    await expect(button(page, 'Worlds')).toBeFocused();
    await button(page, 'Worlds').click();
    await button(page, 'Together').click();
    await host.click();
    await expect(page.getByLabel('Password')).toHaveValue('');
    await button(page, 'Cancel').click();
    await expect(button(page, 'Together')).toBeFocused();
});

test('Home keeps the submit action reachable and discards account fields on Cancel', async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.goto('/');
    const opener = button(page, 'Play together');
    await opener.click();
    await expect(page.getByLabel('Username')).toHaveCount(0);
    await button(page, 'Host').press('Enter');
    await expect(page.getByLabel('Invitation preset')).toHaveValue('View only');
    const include = page.getByLabel('Include my drawing canvas');
    await expect(include).toBeVisible();
    await expect(include).not.toBeChecked();
    const capacity = page.getByLabel('Room capacity');
    await capacity.fill('7');
    await expect(capacity).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Share copy')).toBeInViewport({ ratio: 1 });
    await page.getByLabel('Username').fill('visitor');
    await page.getByLabel('Password').fill('discard');
    await expect(page.getByLabel('Password')).toBeInViewport({ ratio: 1 });
    await button(page, 'Cancel').click();
    await expect(opener).toBeFocused();
    await opener.click();
    await button(page, 'Join').click();
    await expect(page.getByLabel('Password')).toHaveValue('');
    await expect(page.getByLabel('Username')).toHaveValue('');
    await expect(page.getByLabel('I have an account')).toBeChecked();
});

function reopenOnFocus(button: HTMLButtonElement) {
    // Activate as soon as focus returns, before the browser dispatches the queued close event.
    button.addEventListener('focus', () => queueMicrotask(() => button.click()), { once: true });
}

test('Home reopens a fresh room choice immediately after Close', async ({ page }) => {
    await page.goto('/');
    const opener = button(page, 'Play together');
    const join = button(page, 'Join');
    await opener.press('Enter');
    await join.press('Enter');
    await page.getByLabel('Room code').fill('sample');
    await page.getByLabel('Username').fill('visitor');
    await page.getByLabel('Password').fill('discard');

    await opener.evaluate(reopenOnFocus);
    await button(page, 'Close').click();
    await expect(join).toBeVisible();
    await join.press('Enter');
    await expect(page.getByLabel('Room code')).toHaveValue('');
    await expect(page.getByLabel('Username')).toHaveValue('');
    await expect(page.getByLabel('Password')).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(join).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
});
