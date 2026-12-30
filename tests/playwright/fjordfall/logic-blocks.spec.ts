import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    picture,
    place,
    worldFile
} from './studio-controls.ts';

async function reorderActions(page: Page) {
    await button(page, 'Add rule').click();
    const blocks = button(page, 'Logic blocks');
    await expect(blocks).toBeVisible({ timeout: 1500 });
    await blocks.click();
    await button(page, 'When · Choose a trigger').click();
    await page.getByLabel('When').selectOption('Touch begins');
    await button(page, 'If · Always').click();
    await page.getByRole('combobox', { name: 'If', exact: true }).selectOption('Closed');
    await button(page, 'Then 1 · Choose an action').click();
    await page.getByLabel('Then').selectOption('Light up');
    await button(page, 'Add action block').click();
    await expect(button(page, 'Save rule')).toBeDisabled();
    await page.getByLabel('Then').selectOption('Play sound');
    await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Chime');
    await button(page, 'Earlier').click();
    await expect(button(page, 'Then 1 · play Chime on Creation 1')).toHaveAttribute('aria-expanded', 'true');
    await expect.soft(button(page, 'Then 1 · play Chime on Creation 1')).toBeFocused({ timeout: 800 });
    await button(page, 'Then 1 · play Chime on Creation 1').click();
    const stack = page.getByRole('group', { name: 'Logic blocks' });
    await stack.scrollIntoViewIfNeeded();
    await expect(stack).toBeInViewport();
    const add = (await button(page, 'Add action block').boundingBox())!;
    const save = (await button(page, 'Save rule').boundingBox())!;
    expect(add.y + add.height).toBeLessThanOrEqual(save.y);
    for (const name of ['Add action block', 'Save rule']) {
        const control = button(page, name);
        await expect(control).toBeInViewport({ ratio: .99 });
        expect(
            await control.evaluate((node) => {
                const { top, bottom, left, width } = node.getBoundingClientRect();
                return [top + 2, bottom - 2].every((y) =>
                    node.contains(document.elementFromPoint(left + width / 2, y))
                );
            }),
            name
        ).toBe(true);
    }
    await picture(page, 'logic-' + page.viewportSize()?.width);
}

test('build a conditional rule with logic blocks, switch views and reorder its actions', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Advanced rules · 0').click();
    await reorderActions(page);
    if (test.info().project.name === 'phone') {
        await button(page, 'Cancel').click();
        await page.setViewportSize({ width: 844, height: 390 });
        await reorderActions(page);
    }
    await button(page, 'Add action block').click();
    await button(page, 'Earlier').click();
    await button(page, 'Delete action').click();
    await expect(button(page, 'Then 2 · light up Creation 1')).toBeFocused({ timeout: 1000 });
    await button(page, 'Form').click();
    await expect(page.getByLabel('Then').first()).toHaveValue('Play sound');
    await expect(page.getByLabel('Then').last()).toHaveValue('Light up');
    await button(page, 'Logic blocks').click();
    await button(page, 'Then 2 · light up Creation 1').click();
    await button(page, 'Which object · Creation 1').click();
    await expect(button(page, 'Form')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(button(page, 'Save rule')).toBeEnabled();
    await button(page, 'Save rule').click();
    const { world } = await worldFile(page);
    expect(world.objects[0].rules[0]).toMatchObject({
        trigger: 'Touch begins',
        condition: { kind: 'Closed' },
        actions: [{ kind: 'Play sound', sound: 'Chime', target: 'self' }, { kind: 'Light up', target: 'self' }]
    });
});
