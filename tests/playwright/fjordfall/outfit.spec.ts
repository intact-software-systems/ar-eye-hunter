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
