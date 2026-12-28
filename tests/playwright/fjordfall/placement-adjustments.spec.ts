import { expect, test } from '@playwright/test';

import { button, placementPrecision, worldFile } from './studio-controls.ts';

test('Undo walks back rotation, Swim and the water spot, then stops at the original draft', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring into my world']) {
        await button(page, name).click();
    }
    const undo = button(page, 'Undo adjustment');
    await expect(undo).toBeDisabled();
    await button(page, 'Water').click();
    await button(page, 'Swim').click();
    await button(page, 'Rotate').click();
    await undo.click();
    await button(page, 'Powers').click();
    await expect(button(page, 'Swim')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Back').click();
    await undo.click();
    await expect(page.getByText('Make it swim?')).toBeVisible({ timeout: 2500 });
    await undo.click();
    await expect(undo).toBeDisabled();
    await expect(page.getByText('Make it swim?')).toBeHidden();
    await button(page, 'Cancel').click();
    await button(page, 'Powers').click();
    await expect(button(page, 'Stay')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Bring into my world').click();
    await button(page, 'Place here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const [resident] = (await worldFile(page)).world.objects;
    expect(resident.turns).toBe(0);
    expect(resident.swim).toBeUndefined();
});

for (const input of ['coordinates', 'tap']) {
    test('choosing a point by ' + input + ' clears a failed search while Rotate preserves it', async ({ page }) => {
        await page.goto('/');
        for (
            const name of [
                'Choose world',
                'Blank world',
                'Try the trout',
                'Make 3D',
                'Bring into my world',
                'Water',
                'Rotate'
            ]
        ) {
            await button(page, name).click();
        }
        await expect(button(page, 'Visit Archipelago')).toBeVisible({ timeout: 2000 });
        const confirm = button(page, 'Place here');
        await expect(confirm).toBeDisabled();
        if (input === 'coordinates') {
            await placementPrecision(page);
            await page.getByRole('spinbutton', { name: 'X', exact: true }).fill('5');
        }
        else {
            const landscape = page.getByLabel('Fjordfall landscape', { exact: true });
            const box = (await landscape.boundingBox())!;
            await landscape.click({ position: { x: box.width * .7, y: box.height * .5 } });
        }
        await expect(confirm).toBeEnabled({ timeout: 2000 });
        await confirm.click();
        await expect(button(page, 'Saved')).toBeVisible();
        const [resident] = (await worldFile(page)).world.objects;
        expect(resident.turns).toBe(1);
        if (input === 'coordinates') {
            expect(resident.x).toBe(5);
        }
    });
}

test('Undo after rotating a failed Water search keeps placement blocked until a point is chosen', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Choose world',
            'Blank world',
            'Try the trout',
            'Make 3D',
            'Bring into my world',
            'Water',
            'Rotate'
        ]
    ) {
        await button(page, name).click();
    }
    const confirm = button(page, 'Place here');
    await expect(confirm).toBeDisabled();
    await button(page, 'Undo adjustment').click();
    await expect(confirm).toBeDisabled({ timeout: 1500 });
    await expect(button(page, 'Visit Archipelago')).toBeVisible();
    await button(page, 'Land').click();
    await expect(confirm).toBeEnabled();
    await button(page, 'Undo adjustment').click();
    await expect(confirm).toBeDisabled();
    await button(page, 'Try nearby land').click();
    await confirm.click();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.objects).toMatchObject([{ turns: 0 }]);
});
