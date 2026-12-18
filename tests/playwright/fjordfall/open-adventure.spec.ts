import { expect, test, type Page } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

async function adventure(page: Page, title: string) {
    await page.goto('/#studio');
    for (const name of ['Build', 'Games', 'Open adventures']) {
        await button(page, name).click({ timeout: 4500 });
    }
    await page.getByLabel('Adventure idea').selectOption(title);
}
test('ride the lift to deliver a villager then keep a clean course', async ({ page }) => {
    await adventure(page, 'The Floating Village');
    await button(page, 'Rehearse adventure').click();
    await page.keyboard.down('w');
    await expect(page.getByText('Together won')).toBeVisible({ timeout: 16000 });
    await page.keyboard.up('w');
    await button(page, 'Edit world').click();
    await button(page, 'Keep adventure').click();
    expect((await worldFile(page)).world.game?.outcome).toBe('The Floating Village');
});
