import { expect, test } from '@playwright/test';
import { button, picture, place, worldFile } from './studio-controls.ts';

test('write a named variable and use it in a second rule', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Advanced rules · 0').click();
    await button(page, 'Add rule').click();
    await page.getByLabel('When').selectOption('Touch begins');
    const then = page.getByRole('combobox', { name: 'Then' });
    await expect(then.locator('option').filter({ hasText: 'Set variable' })).toHaveCount(1, { timeout: 1200 });
    await then.selectOption('Set variable');
    await expect(button(page, 'Save rule')).toBeDisabled();
    await page.getByRole('textbox', { name: 'Variable name' }).fill('Power');
    await page.getByRole('spinbutton', { name: 'Value' }).fill('3');
    await then.selectOption('Add to variable');
    await expect.soft(page.getByRole('textbox', { name: 'Variable name' })).toHaveValue('Power', { timeout: 500 });
    await expect.soft(page.getByRole('spinbutton', { name: 'Amount' })).toHaveValue('3', { timeout: 500 });
    await then.selectOption('Set variable');
    await button(page, 'Save rule').click();
    await button(page, 'Add rule').click();
    await page.getByLabel('When').selectOption('Touch begins');
    await page.getByRole('combobox', { name: 'If' }).selectOption('Variable at least');
    await button(page, 'Use Power').click();
    await page.getByRole('spinbutton', { name: 'Compare with' }).fill('2');
    await page.getByRole('combobox', { name: 'If' }).selectOption('Variable below');
    await expect(page.getByRole('textbox', { name: 'Variable name' })).toHaveValue('Power', { timeout: 500 });
    await page.getByRole('combobox', { name: 'If' }).selectOption('Variable at least');
    await then.selectOption('Open');
    await button(page, 'Logic blocks').click();
    const condition = button(page, 'If · Power on Creation 1 is at least 2');
    await expect(condition).toBeVisible();
    await condition.scrollIntoViewIfNeeded();
    await picture(page, 'variable');
    await button(page, 'Save rule').click();
    const { world } = await worldFile(page);
    expect(world.objects[0].rules).toMatchObject([
        { actions: [{ kind: 'Set variable', name: 'Power', amount: 3, target: 'self' }] },
        { condition: { kind: 'Variable at least', name: 'Power', amount: 2 } }
    ]);
});
