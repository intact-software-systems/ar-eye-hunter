import { expect, test } from '@playwright/test';

import { button } from './studio-controls.ts';

test('keep a count draft safe while tracing a signal', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Build', 'Games', 'Treasure', 'Done', 'Rules', 'Amber', 'Add rule']) {
        await button(page, name).click();
    }
    const fields = page.getByRole('group', { name: 'Rule fields' });
    await fields.getByRole('combobox', { name: 'When', exact: true }).selectOption('Touch begins');
    await fields.getByRole('combobox', { name: 'Then', exact: true }).selectOption('Add count');
    const amount = fields.getByLabel('Amount');
    await amount.fill('73');
    const trace = button(page, 'Trace signal');
    await expect(trace).toBeHidden();
    await button(page, 'Save rule').click();
    await trace.click();
    await button(page, 'Signal to Topaz').click();
    await button(page, 'Cancel').click();
    await button(page, 'Edit rule').click();
    await expect(amount).toHaveValue('73');
    await button(page, 'Cancel').click();
    await expect(trace).toBeEnabled();
});
