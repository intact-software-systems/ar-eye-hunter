import { expect, test, type Page } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

async function visibleFaceFraction(bytes: string) {
    const image = new Image();
    image.src = 'data:image/png;base64,' + bytes;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let light = 0;
    for (let offset = 0; offset < pixels.length; offset += 4) {
        if (pixels[offset + 1] > 160 && pixels[offset + 2] > 160) {
            light++;
        }
    }
    return light / (image.width * image.height);
}

async function expectCubeFace(page: Page, side: string) {
    const face = button(page, 'View ' + side);
    const pixels = await face.screenshot();
    expect.soft(await page.evaluate(visibleFaceFraction, pixels.toString('base64')), side).toBeGreaterThan(0.5);
    // An opposite face can occlude the label even while the expected button has a bounding box.
    const withoutLabel = await face.screenshot({
        style: '[aria-label="View ' + side + '"] { color: transparent !important; }'
    });
    expect.soft(pixels.equals(withoutLabel), side + ' label must be painted').toBe(false);
    const clickable = await face.evaluate((control) => {
        const { x, y, width, height } = control.getBoundingClientRect();
        return document.elementFromPoint(x + width / 2, y + height / 2)?.closest('button') === control;
    });
    expect.soft(clickable, side + ' must receive taps').toBe(true);
}

test('view cube shows the selected face and keeps its corners and drag controls', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    for (const name of ['Start drawing', 'Try the trout', 'Make 3D']) {
        await button(page, name).click();
    }
    const view = page.getByLabel('Camera view', { exact: true });
    for (const side of ['Front', 'Left', 'Top', 'Bottom', 'Back', 'Right']) {
        await page.getByLabel('Choose angle').selectOption(side);
        await expect(view).toHaveText(side);
        await picture(page, 'view-cube-' + side);
        await expectCubeFace(page, side);
    }
    await button(page, 'View Front top right').click();
    await expect(view).toHaveText('Front top right');
    await button(page, 'Side').click();
    const face = (await button(page, 'View Right').boundingBox())!;
    await page.mouse.move(face.x + face.width / 2, face.y + face.height / 2);
    await page.mouse.down();
    await page.mouse.move(face.x + face.width, face.y, { steps: 4 });
    await page.mouse.up();
    await expect(view).toHaveText('Free');
});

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
        await expectCubeFace(page, side);
        const canvas = page.getByLabel('Creation workshop', { exact: true });
        // The trout spans 44 by 16 cells. Its upper tail occupies the last two columns of row 1.
        const hit = await canvas.evaluate((surface) => {
            const { x, y, width, height } = surface.getBoundingClientRect();
            const cell = 0.7 * Math.min(width / 44, height / 16);
            const target = document.elementFromPoint(x + width / 2 + 21 * cell, y + height / 2 - 6.5 * cell);
            return target?.getAttribute('aria-label');
        });
        expect(hit).toBe('Creation workshop');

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

test('compact camera controls stay clear of the canvas and presets', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    for (const name of ['Start drawing', 'Try the trout', 'Make 3D']) {
        await button(page, name).click();
    }
    const angle = page.getByLabel('Choose angle');
    await angle.selectOption('Back');
    for (const viewport of [{ width: 320, height: 568 }, { width: 480, height: 320 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(viewport);
        const canvas = (await page.getByLabel('Creation workshop', { exact: true }).boundingBox())!;
        const cube = (await page.getByRole('group', { name: 'View cube' }).boundingBox())!;
        const menu = (await angle.boundingBox())!;
        const top = (await button(page, 'Top').boundingBox())!;
        expect(cube.y + cube.height).toBeLessThanOrEqual(canvas.y);
        expect(menu.y + menu.height).toBeLessThanOrEqual(canvas.y);
        expect(top.x + top.width).toBeLessThanOrEqual(cube.x);
        await picture(page, 'drawing-side-controls-' + viewport.width);
        for (const name of ['Turn forward left', 'Set as front', 'Turn forward right', 'Draw', 'Create', 'Build']) {
            const hit = await button(page, name).evaluate((control) => {
                const { x, y, width, height } = control.getBoundingClientRect();
                for (const fraction of [0.15, 0.5, 0.85]) {
                    const target = document.elementFromPoint(x + width * fraction, y + height / 2);
                    if (target?.closest('button') !== control) {
                        return false;
                    }
                }
                return control.scrollWidth <= control.clientWidth;
            });
            expect.soft(hit, name + ' at ' + viewport.width).toBe(true);
        }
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
