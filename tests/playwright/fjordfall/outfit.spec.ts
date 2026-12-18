import { expect, test } from '@playwright/test';
import { draftBootAndGoHome, selectBootDraft } from './explorer-controls.ts';
import { button, picture } from './studio-controls.ts';

test('fit a drawn tail and jacket and undo a whole outfit', async ({ page }) => {
    await page.goto('/');
    await draftBootAndGoHome(page);
    await button(page, 'My explorer').click();
    await button(page, 'Wear').click();
    await selectBootDraft(page);
    const where = page.getByLabel('Wear as');
    for (const slot of ['Jacket', 'Hair', 'Horns', 'Tail']) {
        await where.selectOption(slot, { timeout: 3000 });
        await button(page, 'Try on').click();
    }
    await page.getByLabel('Drawing fit').selectOption('Small');
    await button(page, 'Turn right').click();
    await picture(page, 'tail');
    await button(page, 'Keep explorer').click();
    await expect(button(page, 'Undo outfit')).toBeEnabled();
    await button(page, 'Undo outfit').click();
    await expect(button(page, 'Remove')).toBeDisabled();
    await where.selectOption('Jacket');
    await expect(button(page, 'Remove')).toBeDisabled();
});

test('borrow the boot as wings and fly back to my launch point', async ({ page }) => {
    await page.goto('/');
    await draftBootAndGoHome(page);
    for (const label of ['Choose world', 'Grasslands', 'Play menu', 'Become a drawing']) {
        await button(page, label).click();
    }
    await selectBootDraft(page);
    await button(page, 'Borrow a feature').click({ timeout: 3000 });
    await page.getByLabel('Borrow as').selectOption('Wings');
    await button(page, 'Keep feature').click();
    await expect(page.getByText('Explorer saved on this device.')).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Play menu').click();
    await button(page, 'Fly with wings').click();
    const height = page.getByLabel('Flight height');
    const before = await height.innerText();
    await page.keyboard.down('r');
    await expect(height).not.toHaveText(before);
    await page.keyboard.up('r');
    await picture(page, 'wings');
    await button(page, 'Land at start').click();
    await expect(button(page, 'Camera')).toBeVisible();
    await expect(button(page, 'Free flight')).toBeVisible();
});
