import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    place
} from './studio-controls.ts';

test('read walking controls below the path and find usable shots before locked ones', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    for (const name of ['Build', 'Games', 'Sandbox', 'Enter world', 'Show controls']) {
        await button(page, name).click();
    }
    const help = page.getByRole('note', { name: 'Movement controls' });
    await picture(page, 'movement');
    expect.soft(await help.evaluate((node) => node.getBoundingClientRect().top / innerHeight)).toBeGreaterThan(.6);
    await button(page, 'Hide controls').click();
    await button(page, 'Play menu').click();
    await button(page, 'Shots').click();
    await picture(page, 'shots');
    const arrival = await button(page, 'Arrival').boundingBox();
    const drive = await button(page, 'Low drive').boundingBox();
    expect(arrival!.y).toBeLessThan(drive!.y);
});

test('find the working belt and return from a parcel rule to the same list', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    for (const name of ['Build', 'Landmarks', 'Village', 'Add delivery line', 'Machines']) {
        await button(page, name).click();
    }
    const belt = button(page, 'Delivery line');
    await picture(page, 'working-parts');
    await expect.soft(belt).toBeInViewport({ ratio: .98, timeout: 1200 });
    await expect.soft(belt).toContainText('Conveyor', { timeout: 1200 });
    for (const roof of ['Mill roof', 'Shop roof']) {
        await expect.soft(button(page, roof)).toBeVisible({ timeout: 1200 });
    }
    await belt.click();
    await expect.soft(page.getByText('When cargo arrives, start the belt.')).toBeInViewport({ timeout: 1200 });
    await expect(button(page, 'Test machine')).toBeInViewport();
    await picture(page, 'belt');
    await button(page, 'Deselect').click();
    await button(page, 'Rules').click();
    const parcel = button(page, 'Parcel');
    await expect.soft(parcel).toBeInViewport({ ratio: .98, timeout: 1200 });
    await picture(page, 'rules-list');
    await parcel.click();
    await expect(button(page, 'Add rule')).toBeInViewport();
    await picture(page, 'parcel');
    await expect(button(page, 'Hide object tools')).toBeInViewport({ timeout: 1500 });
    await button(page, 'Hide object tools').click();
    await expect(button(page, 'Shape')).toBeHidden();
    await button(page, 'Add rule').click();
    await picture(page, 'focused-rule');
    const back = button(page, 'Back to Rules');
    await expect(back).toBeInViewport({ ratio: .98, timeout: 1200 });
    await back.press('Enter');
    await expect(button(page, 'Rules')).toHaveAttribute('aria-pressed', 'true');
    await expect(parcel).toBeFocused();
});

test('choose a Build intent and return to that list from the editor', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await expect(button(page, 'Deselect')).toBeInViewport();
    await button(page, 'Deselect').click();
    await expect(button(page, 'My creations')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Nature').click();
    await expect(page.getByLabel('Landscape type')).toBeVisible();
    await expect(button(page, 'Creation 1')).toHaveCount(0);
    await button(page, 'Done').click();
    await expect(button(page, 'My creations')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Games').click();
    await expect(button(page, 'Create game')).toBeVisible();
    await expect(button(page, 'Creation 1')).toHaveCount(0);
    await button(page, 'Done').click();
    await expect(button(page, 'My creations')).toHaveAttribute('aria-pressed', 'true');

    for (const [intent, tool] of [['Machines', 'Motor'], ['Rules', 'Add rule'], ['My creations', 'Abilities']]) {
        await button(page, intent).click();
        const creation = button(page, 'Creation 1');
        await creation.click();
        await expect(button(page, tool)).toBeVisible();
        await button(page, intent === 'Rules' ? 'Back to Rules' : 'Deselect').click();
        await expect(creation).toBeFocused();
        await expect(button(page, intent)).toHaveAttribute('aria-pressed', 'true');
    }
});

for (const [intent, action] of [['Machines', 'Edit creation'], ['Rules', 'Make a copy']]) {
    test('return to ' + intent + ' after cancelling ' + action, async ({ page }) => {
        await page.goto('/#studio');
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
        await place(page);
        await button(page, 'Deselect').click();
        await button(page, intent).click();
        const creation = button(page, 'Creation 1');
        await creation.click();
        if (action === 'Make a copy') {
            await button(page, 'Shape').click();
            await page.getByText('More actions', { exact: true }).click();
        }
        await button(page, action).click();
        await button(page, action === 'Edit creation' ? 'Discard edits' : 'Cancel').click();
        await button(page, intent === 'Rules' ? 'Back to Rules' : 'Deselect').click();
        await expect(creation).toBeFocused();
        await expect(button(page, intent)).toHaveAttribute('aria-pressed', 'true');
    });
}

test('return to the same keyboard selection among repeated names', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Make copies').click();
    await button(page, 'Scatter').click();
    await page.getByRole('combobox', { name: 'Copies' }).selectOption('24');
    await page.getByRole('combobox', { name: 'Radius' }).selectOption('24');
    await page.getByLabel('Copy preview').click();
    await page.getByRole('button', { name: /Place \d+ copies/ }).click();
    await button(page, 'Done selecting').click();
    await button(page, 'Deselect').click();

    const rows = button(page, 'Creation 1');
    expect(await rows.count()).toBeGreaterThan(9);
    const last = rows.last();
    await last.scrollIntoViewIfNeeded();
    await last.press('Enter');
    await expect(button(page, 'Reposition')).toBeFocused();
    await expect(button(page, 'Shape')).toBeInViewport({ ratio: .98 });
    await button(page, 'Deselect').click();
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: .98 });
});
