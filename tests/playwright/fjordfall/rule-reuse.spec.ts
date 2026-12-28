import { expect, test } from '@playwright/test';
import { button, picture, worldFile } from './studio-controls.ts';

test('reuse a rule, cancel it, then choose a fresh target and save a separate copy', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Treasure').click();
    await button(page, 'Done').click();
    await button(page, 'Amber').click();
    await button(page, 'Advanced rules · 0').click();
    await button(page, 'Add rule').click();
    await page.getByLabel('When').selectOption('Touch begins');
    await page.getByLabel('Then').selectOption('Open');
    await button(page, 'Which object · Amber').click();
    await page.locator('.targets').getByRole('button', { name: 'Topaz' }).click();
    await button(page, 'Confirm · Topaz').click();
    await button(page, 'Save rule').click();
    await button(page, 'Sunstone').click();
    await button(page, 'Advanced rules · 0').click();
    const reuse = button(page, 'Reuse rule');
    await expect(reuse).toBeVisible({ timeout: 1800 });
    await reuse.click();
    await page.keyboard.press('Escape');
    await expect(reuse).toBeFocused();
    for (let i = 0; i < 2; i++) {
        await reuse.click();
        await expect(page.getByText('When I touch this creation, open Topaz.')).toBeVisible();
        const sources = page.getByLabel('Copy from');
        await sources.scrollIntoViewIfNeeded();
        expect((await sources.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await picture(page, 'reuse');
        await button(page, 'Use this rule').click();
        await expect(button(page, 'Save rule')).toBeDisabled();
        await expect(button(page, 'Try rule')).toBeDisabled();
        if (i === 0) {
            await button(page, 'Cancel').click();
            await expect(button(page, 'Edit rule')).toHaveCount(0);
        }
    }
    await button(page, 'Choose target').click();
    await page.locator('.targets').getByRole('button', { name: 'Amber' }).click();
    await button(page, 'Confirm · Amber').click();
    await button(page, 'Save rule').click();
    await expect(page.getByText('When I touch this creation, open Amber.')).toBeVisible();
    await picture(page, 'copied-rule');
    const { world } = await worldFile(page);
    const [a, b, c] = world.objects;
    expect(a.rules[0].actions[0].target).toBe(b.id);
    expect(c.rules[0].actions[0].target).toBe(a.id);
    expect(a.rules[0].id).not.toBe(c.rules[0].id);
});
