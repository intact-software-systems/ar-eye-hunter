import { expect, test } from '@playwright/test';

import { addPageStyle } from '../page-headers/add-page-style.ts';
import { button, worldFile } from './studio-controls.ts';

test('missing targets follow the numbered steps through reordering and repair', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.goto('/#studio');
    for (
        const name of ['More tools', 'Build', 'Games', 'Treasure', 'Done', 'Amber', 'Advanced rules · 0', 'Add rule']
    ) {
        await button(page, name).click();
    }
    const fields = page.getByRole('group', { name: 'Rule fields' });
    await fields.getByRole('combobox', { name: 'When', exact: true }).selectOption('Touch begins');
    await expect.soft(fields).toContainText(/If\s*optional/i, { timeout: 1000 });
    await expect(fields.getByRole('combobox', { name: 'If', exact: true })).toHaveValue('');
    const actions = fields.getByRole('combobox', { name: 'Then', exact: true });
    for (const kind of ['Open', 'Light up', 'Close', 'Play sound']) {
        if (kind !== 'Open') {
            await button(page, 'Add another action').click();
        }
        await actions.last().selectOption(kind);
        if (kind === 'Open' || kind === 'Close') {
            await button(page, 'Which object · Amber').last().click();
            await page.locator('.targets').getByRole('button', { name: 'Topaz' }).click();
            await button(page, 'Confirm · Topaz').click();
        }
    }
    await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Chime');
    for (const name of ['Save rule', 'Sunstone', 'Advanced rules · 0', 'Reuse rule', 'Use this rule']) {
        await button(page, name).click();
    }
    await button(page, 'Later').first().click();
    const save = button(page, 'Save rule');
    await expect(save).toBeDisabled();
    await expect(button(page, 'Try rule')).toBeDisabled();
    await expect.soft(fields.getByText(/choose a target/i)).toHaveCount(2, { timeout: 1000 });
    await expect(fields).toContainText(/When.*If.*Then 1.*Then 2.*Then 3.*Then 4/s, { timeout: 1000 });
    const footer = await save.boundingBox();
    if (!footer) {
        throw new Error('Save rule is missing');
    }
    for (const control of await fields.locator('button,select').all()) {
        await control.scrollIntoViewIfNeeded();
        await expect(control).toBeInViewport({ ratio: 0.99 });
        const box = await control.boundingBox();
        if (!box) {
            throw new Error('Rule control is hidden');
        }
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        expect(box.y + box.height).toBeLessThanOrEqual(footer.y);
    }
    await button(page, 'Logic blocks').click();
    await button(page, 'Then 2 · Open · Choose target').click();
    await expect(page.getByRole('group', { name: 'Logic blocks' })).toContainText(/choose a target/i);
    await button(page, 'Form').click();
    for (const [index, name] of ['Amber', 'Topaz'].entries()) {
        const step = fields.getByRole('group', { name: 'Action ' + (index + 2), exact: true });
        await expect(step).toContainText(/choose a target/i);
        await expect(save).toBeDisabled();
        await step.getByRole('button', { name: 'Choose target' }).click();
        await page.locator('.targets').getByRole('button', { name }).click();
        await button(page, 'Confirm · ' + name).click();
        await expect(step).not.toContainText(/choose a target/i);
    }
    await save.click();
    const { world } = await worldFile(page);
    const [amber, topaz, sunstone] = world.objects;
    expect(sunstone.rules[0].actions).toMatchObject([
        { kind: 'Light up', target: 'self' },
        { kind: 'Open', target: amber.id },
        { kind: 'Close', target: topaz.id },
        { kind: 'Play sound', target: 'self', sound: 'Chime' }
    ]);
});

test('long rule choices remain readable with larger text in a narrow tray', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.goto('/#studio');
    for (
        const name of ['More tools', 'Build', 'Games', 'Treasure', 'Done', 'Amber', 'Advanced rules · 0', 'Add rule']
    ) {
        await button(page, name).click();
    }
    await page.getByRole('combobox', { name: 'When', exact: true }).selectOption('Creation arrives');
    await page.getByRole('combobox', { name: 'If', exact: true }).selectOption('Variable at least');
    await page.getByRole('combobox', { name: 'Then', exact: true }).selectOption('Add to variable');
    await addPageStyle(page, ':root { font-size: 125% !important }');

    for (const name of ['When', 'If', 'Then']) {
        const choice = page.getByRole('combobox', { name, exact: true });
        await choice.scrollIntoViewIfNeeded();
        await expect(choice).toBeInViewport({ ratio: 0.99 });
        const space = await choice.evaluate((select: HTMLSelectElement) => {
            const context = document.createElement('canvas').getContext('2d');
            if (!context) {
                throw new Error('Cannot measure the selected text');
            }
            const style = getComputedStyle(select);
            context.font = style.font;
            const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
            return select.clientWidth - padding - context.measureText(select.selectedOptions[0].text).width;
        });
        expect.soft(space, name).toBeGreaterThanOrEqual(0);
    }
});
