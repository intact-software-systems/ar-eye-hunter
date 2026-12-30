import {
    expect,
    test,
    type Page
} from '@playwright/test';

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
    const face = page.getByRole('group', { name: 'View cube' }).getByText(side, { exact: true }).first();
    const pixels = await face.screenshot();
    const light = await page.evaluate(visibleFaceFraction, pixels.toString('base64'));
    expect.soft(light, side).toBeGreaterThan(.5);
    // Hide only the intended label. A mirrored rear face may cover it in WebKit.
    await face.evaluate((label) => label.style.color = 'transparent');
    const withoutLabel = await face.screenshot();
    await face.evaluate((label) => label.style.removeProperty('color'));
    expect.soft(
        await page.evaluate(visibleFaceFraction, withoutLabel.toString('base64')),
        side + ' label must be painted'
    ).toBeGreaterThan(light + .005);
}

test('view cube shows the selected face and keeps its corners and drag controls', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }
    await button(page, 'Camera').click();
    const view = page.getByLabel('Camera view', { exact: true });
    for (const side of ['Front', 'Left', 'Top', 'Bottom', 'Back', 'Right']) {
        await page.getByLabel('Choose angle').selectOption(side);
        await expect(view).toHaveText(side);
        await picture(page, 'view-cube-' + side);
        await expectCubeFace(page, side);
    }
    for (
        const corner of [
            'Front top right',
            'Front top left',
            'Front bottom right',
            'Front bottom left',
            'Back top right',
            'Back top left',
            'Back bottom right',
            'Back bottom left'
        ]
    ) {
        await page.getByLabel('Choose angle').selectOption(corner);
        await expect(view).toHaveText(corner);
    }
    await button(page, 'Side').click();
    const face = (await page.getByRole('group', { name: 'View cube' }).getByText('Right', { exact: true }).first()
        .boundingBox())!;
    await page.mouse.move(face.x + face.width / 2, face.y + face.height / 2);
    await page.mouse.down();
    await page.mouse.move(face.x + face.width, face.y, { steps: 4 });
    await page.mouse.up();
    await expect(view).toHaveText('Free');
});

test('drawing side stays with the sketch when a different face becomes front', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }
    const views = page.getByRole('dialog', { name: 'Edit six views' });
    const cameraCue = page.getByRole('group', { name: 'View cube' }).getByText('Drawing side', { exact: true });
    for (const side of ['Back', 'Right']) {
        await button(page, 'Camera').click();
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
        await button(page, 'Done').click();
        const canvas = page.getByLabel('Creation workshop', { exact: true });
        // The trout spans 44 by 16 cells. Its upper tail occupies the last two columns of row 1.
        const hit = await canvas.evaluate((surface) => {
            const { x, y, width, height } = surface.getBoundingClientRect();
            const cell = 0.7 * Math.min(width / 44, height / 16);
            const target = document.elementFromPoint(x + width / 2 + 21 * cell, y + height / 2 - 6.5 * cell);
            return target?.getAttribute('aria-label');
        });
        expect(hit).toBe('Creation workshop');

        await button(page, 'Paint').click();
        await button(page, 'Pixel patterns').click();
        const pattern = page.getByRole('combobox', { name: 'View', exact: true });
        await expect(pattern.getByRole('option', { name: /Drawing side/ })).toHaveText(new RegExp(side));
        await pattern.selectOption(side);
        await button(page, 'Cancel').click();

        await button(page, 'Shape').click();
        await button(page, 'Edit details').click();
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

test('use compact camera controls and return to an unobstructed canvas', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }
    const angle = page.getByLabel('Choose angle');
    for (const viewport of [{ width: 320, height: 568 }, { width: 480, height: 320 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(viewport);
        await button(page, 'Camera').click();
        await angle.selectOption('Back');
        await expectCubeFace(page, 'Back');
        await picture(page, 'drawing-side-controls-' + viewport.width);
        for (
            const name of ['Top', 'Turn forward left', 'Set as front', 'Turn forward right', 'Done', 'Draw', 'Build']
        ) {
            await button(page, name).scrollIntoViewIfNeeded();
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
        await button(page, 'Done').click();
        await expect(angle).toBeHidden();
        await page.getByLabel('Creation workshop', { exact: true }).click({ trial: true });
    }
});

test('drawing side and tools fit alongside all six views on a small phone', async ({ page }) => {
    await page.goto('/');
    for (
        const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Shape', 'Edit details', 'Edit six views']
    ) {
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

test('camera directions have full sized touch targets', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Camera']) {
        await button(page, name).click();
    }
    const controls = page.getByRole('region', { name: 'Camera controls' });
    const small = await controls.locator('button,select').evaluateAll((elements) =>
        elements.filter((element) => {
            const bounds = element.getBoundingClientRect();
            return getComputedStyle(element).visibility === 'visible' && Math.min(bounds.width, bounds.height) < 44;
        }).map((element) => element.getAttribute('aria-label') ?? element.textContent)
    );
    expect(small).toEqual([]);
});

test('collapsed sculpt shows whether a stroke will add or remove', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Shape', 'Edit details', 'Sculpt']) {
        await button(page, name).click();
    }
    for (const operation of ['Remove', 'Add']) {
        await button(page, operation).click();
        await button(page, 'Hide tools').click();
        const shape = button(page, 'Shape');
        expect(await shape.innerText()).toContain(operation);
        await expect(shape).toHaveAccessibleDescription(operation);
        await shape.click();
        await expect(button(page, operation)).toHaveAttribute('aria-pressed', 'true');
    }
});

for (const mode of ['Pan', 'Orbit']) {
    test('camera ' + mode + ' preserves part selection on a model drag', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/#studio');
        for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Parts']) {
            await button(page, name).click();
        }
        const selection = page.getByText(/blocks selected/);
        await expect(selection).toHaveText('✓ 0 blocks selected');
        if (mode === 'Orbit') {
            await button(page, 'Hide tools').click();
        }
        await button(page, 'Camera').click();
        const controls = page.getByRole('region', { name: 'Camera controls' });
        expect.soft(await controls.getByRole('button', { name: 'Orbit' }).getAttribute('aria-pressed')).toBe('false');
        await button(page, 'Front').click();
        await controls.getByRole('button', { name: mode, exact: true }).click();
        await button(page, 'Done').click();
        const canvas = page.getByLabel('Creation workshop', { exact: true });
        const initial = await canvas.screenshot();
        const box = (await canvas.boundingBox())!;
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 52, y, { steps: 5 });
        await page.mouse.up();
        await expect.poll(async () => (await canvas.screenshot()).equals(initial)).toBe(false);
        if (mode === 'Orbit') {
            await button(page, 'Parts').click();
        }
        await expect(selection).toHaveText('✓ 0 blocks selected', { timeout: 1500 });
        await expect(page.getByLabel('Camera view', { exact: true })).toHaveText(mode === 'Orbit' ? 'Free' : 'Front');
    });
}

test('camera controls fit when pinned tools are collapsed in landscape', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/');
    for (const name of ['Settings', 'Workspace layout', 'Advanced']) {
        await button(page, name).click();
    }
    await page.getByLabel('Workspace preset').selectOption('Sculptor');
    await button(page, 'Apply layout').click();
    await expect(page.getByText('Layout saved on this device.')).toBeVisible();
    for (const name of ['Close', 'Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Shortcut 1 Raise')).toBeVisible();
    await button(page, 'Camera').click();
    const menu = page.getByRole('region', { name: 'Camera controls' });
    const bounds = (await menu.boundingBox())!;
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(844);
    await button(page, 'Top').click();
    await button(page, 'Done').click();
    await expect(button(page, 'Shortcut 1 Raise')).toBeVisible();
});

test('an open camera turns the model without applying the hidden Remove brush', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Shape',
            'Edit details',
            'Sculpt',
            'Remove',
            'Camera',
            'Front'
        ]
    ) {
        await button(page, name).click();
    }
    const undo = page.getByRole('button', { name: 'Undo', exact: true, disabled: false });
    await expect(undo).toHaveCount(0);
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    await canvas.click();
    await expect.soft(undo).toHaveCount(0);
    const box = (await canvas.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 48, y, { steps: 5 });
    await page.mouse.up();
    await expect.soft(undo).toHaveCount(0);
    await expect(page.getByLabel('Camera view', { exact: true })).toHaveText('Free', { timeout: 1500 });
    await button(page, 'Done').click();
    await expect(button(page, 'Remove')).toHaveAttribute('aria-pressed', 'true');
    await canvas.click();
    await expect(undo).toBeEnabled();
});

test('camera stays open on rotation but closes for a different creation', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    await button(page, 'Build tools').click();
    await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Camera').click();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(button(page, 'Done')).toBeVisible();
    await button(page, 'Build').click();
    await button(page, 'Creation 1').click();
    await button(page, 'Edit creation').click();
    await expect(button(page, 'Apply changes')).toBeVisible({ timeout: 2000 });
    await expect(button(page, 'Discard edits')).toBeVisible();
    await expect(button(page, 'Camera')).toHaveAttribute('aria-expanded', 'false');
});
