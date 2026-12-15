import { expect, test, type Page } from '@playwright/test';

import { button } from './studio-controls.ts';

async function choose(page: Page, ...names: string[]) {
    for (const name of names) {
        await button(page, name).click();
    }
}

test('a flying driver learns the ground control that is actually on screen', async ({ page, hasTouch }) => {
    await page.goto('/#studio');
    await choose(page, 'Try the trout', 'Make 3D', 'Abilities', 'Fly', 'Keep ability', 'Drive', 'Try Drive');
    const note = page.getByRole('note', { name: 'How to try Drive' });
    await expect(note).toContainText('Forward');
    if (hasTouch) {
        await expect(button(page, 'Forward')).toBeVisible();
        await expect(button(page, 'Ascend')).toBeVisible();
    }
    else {
        await expect(page.getByRole('note', { name: 'Movement controls' })).toContainText(/drive.*ascend/i);
    }
    await page.keyboard.down('w');
    await expect(page.getByRole('status', { name: 'Ability worked' })).toContainText('drove');
    await page.keyboard.up('w');
});
