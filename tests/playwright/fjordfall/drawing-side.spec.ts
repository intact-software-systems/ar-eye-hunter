import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('drawing side stays with the sketch when a different face becomes front', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    for (const name of ['Start drawing', 'Try the trout', 'Make 3D']) {
        await button(page, name).click();
    }
    const views = page.getByRole('dialog', { name: 'Edit six views' });
    const cameraCue = page.getByRole('group', { name: 'View cube' }).getByText('Drawing side', { exact: true });
    for (const side of ['Back', 'Right']) {
        if (side === 'Right') {
            await button(page, 'Side').click();
            await button(page, 'Set as front').click();
            await expect(page.getByLabel('Camera view', { exact: true })).toHaveText('Front');
        }
        const angle = page.getByLabel('Choose angle');
        await expect(cameraCue).toBeHidden();
        await expect(angle.getByRole('option', { name: /Drawing side/ })).toHaveText(new RegExp(side));
        await angle.selectOption(side);
        await expect(page.getByLabel('Camera view', { exact: true })).toHaveText(side);
        await expect(cameraCue).toBeVisible();
        await picture(page, 'drawing-side-angle-' + side);

        await button(page, 'Pixel patterns').click();
        const pattern = page.getByRole('combobox', { name: 'View', exact: true });
        await expect(pattern.getByRole('option', { name: /Drawing side/ })).toHaveText(new RegExp(side));
        await pattern.selectOption(side);
        await button(page, 'Cancel').click();

        await button(page, 'Edit six views').click();
        const expand = button(page, 'Expand ' + side);
        await expect(expand).toContainText('Drawing side');
        await expect(expand).toHaveAccessibleDescription(/Drawing side/);
        await picture(page, side === 'Back' ? 'drawing-side' : 'drawing-side-new-front');
        await expand.click();
        await expect(button(page, 'All views')).toContainText('Drawing side');
        await expect(button(page, 'All views')).toHaveAccessibleDescription(/Drawing side/);
        await expect(views.getByLabel(side + ' blocks', { exact: true })).toBeVisible();

        await views.getByRole('button', { name: 'Colours and surfaces' }).click();
        const sample = page.getByLabel('Sample view');
        await expect(sample.getByRole('option', { name: /Drawing side/ })).toHaveText(new RegExp(side));
        await sample.selectOption(side);
        await button(page, 'Cancel').click();
        await button(page, 'Done').click();
    }
});

test('drawing side and tools fit alongside all six views on a small phone', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Try the trout', 'Make 3D', 'Edit six views']) {
        await button(page, name).click();
    }
    const dialog = page.getByRole('dialog', { name: 'Edit six views' });
    for (const viewport of [{ width: 480, height: 320 }, { width: 568, height: 320 }, { width: 320, height: 568 }]) {
        await page.setViewportSize(viewport);
        const remove = dialog.getByRole('button', { name: 'Remove', exact: true });
        const bounds = (await remove.boundingBox())!;
        const front = (await button(page, 'Expand Front').boundingBox())!;
        if (viewport.width > viewport.height) {
            expect(bounds.x + bounds.width).toBeLessThanOrEqual(front.x);
        }
        for (const side of ['Front', 'Right', 'Top', 'Back', 'Left', 'Bottom']) {
            await expect(button(page, 'Expand ' + side)).toBeInViewport({ ratio: 1 });
            await expect(dialog.getByLabel(side + ' blocks', { exact: true })).toBeInViewport({ ratio: 1 });
        }
        const back = button(page, 'Expand Back');
        const cue = back.getByText('Drawing side');
        await expect(cue).toBeVisible();
        const label = (await cue.boundingBox())!;
        const buttonBounds = (await back.boundingBox())!;
        expect(label.x).toBeGreaterThanOrEqual(buttonBounds.x);
        expect(label.x + label.width).toBeLessThanOrEqual(buttonBounds.x + buttonBounds.width);
        await picture(page, 'drawing-side-' + viewport.width);
    }
});
