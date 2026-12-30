import { expect, test } from '@playwright/test';

import {
    button,
    placementPrecision,
    worldFile
} from './studio-controls.ts';

test.beforeEach(async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Choose spot', 'Place here']) {
        await button(page, name).click();
    }
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
});

for (const action of ['Move again', 'Edit creation']) {
    test(action + ' returns to the placed creation until I request tools', async ({ page }) => {
        const saved = page.getByText(/lives here · Saved/);
        const original = await saved.innerText();
        const cancel = action === 'Move again' ? 'Cancel' : 'Discard edits';
        for (const exit of [cancel, 'Escape', 'Back one stage', 'Browser Back']) {
            await button(page, action).press('Enter');
            await expect(button(page, cancel)).toBeVisible();
            if (exit === 'Escape') {
                await page.keyboard.press('Escape');
            }
            else if (exit === 'Browser Back') {
                await page.goBack();
            }
            else {
                await button(page, exit).click();
            }
            await expect(button(page, action)).toBeFocused({ timeout: 2500 });
            await expect(saved).toHaveText(original);
            await expect(button(page, 'Abilities')).toBeHidden();
        }
        await button(page, 'Build tools').click();
        await button(page, action === 'Move again' ? 'Reposition' : action).click();
        await button(page, cancel).click();
        await expect(button(page, 'Reposition')).toBeVisible();
    });
}

test('Back keeps my changed draft available without announcing another placement', async ({ page }) => {
    await button(page, 'Edit creation').click();
    const name = page.getByLabel('Object name');
    await name.fill('Little trout');
    await name.press('Enter');
    await button(page, 'Back one stage').click();
    await expect(button(page, 'Abilities')).toBeVisible();
    await expect(button(page, 'Undo placement')).toBeHidden();
    await button(page, 'Create').click();
    await expect(name).toHaveValue('Little trout');
});

for (const step of ['Move again', 'Edit creation', 'Test as is', 'Save as new']) {
    test('Cancel after ' + step + ' restores the same resident and the control that opened it', async ({ page }) => {
        const original = (await worldFile(page)).world.objects;
        expect(original).toHaveLength(1);
        await button(page, 'Close').click();

        const opener = button(page, step === 'Move again' ? step : 'Edit creation');
        await opener.click();
        if (step === 'Move again') {
            await placementPrecision(page);
            const x = page.getByRole('spinbutton', { name: 'X' });
            const proposed = String(original[0].x + 2);
            await x.fill(proposed);
            await expect(x).toHaveValue(proposed);
        }
        else {
            const name = page.getByLabel('Object name');
            await name.fill('Trial trout');
            await name.press('Enter');
            if (step === 'Test as is') {
                await button(page, 'Test as is').click();
                await button(page, 'Back').click();
            }
            else if (step === 'Save as new') {
                await button(page, 'Save as new').click();
                await button(page, 'Cancel').click();
            }
            await expect(name).toHaveValue('Trial trout');
        }
        await button(page, step === 'Move again' ? 'Cancel' : 'Discard edits').click();
        await expect(opener).toBeFocused({ timeout: 2500 });
        await expect(page.getByText(/lives here · Saved/)).toBeVisible();
        expect((await worldFile(page)).world.objects).toEqual(original);
        await button(page, 'Close').click();
        await opener.click();
        if (step === 'Move again') {
            await placementPrecision(page);
            expect(Number(await page.getByRole('spinbutton', { name: 'X' }).inputValue())).toBe(original[0].x);
        }
        else {
            await expect(page.getByLabel('Object name')).toHaveValue(original[0].name);
        }
    });
}
