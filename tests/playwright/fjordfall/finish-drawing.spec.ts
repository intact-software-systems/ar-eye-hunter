import {
    expect,
    test,
    type Page
} from '@playwright/test';
import {
    button,
    drawBoot,
    drawSquare,
    worldFile
} from './studio-controls.ts';

test('compare five finishes under the same light then place the toy with its own colours', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await drawSquare(page);
    for (const step of ['Make 3D', 'Paint', 'Try finishes']) {
        await button(page, step).click({ timeout: 3800 });
    }
    await expect(button(page, 'Done')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Mechanical')).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(button(page, 'Original')).toBeInViewport({ ratio: 1 });
    for (const finish of ['Soft', 'Magical', 'Mechanical', 'Wooden', 'Wild']) {
        await button(page, finish).click();
        await expect(button(page, finish)).toHaveAttribute('aria-pressed', 'true');
    }
    await button(page, 'Turn around').click();
    await button(page, 'Keep finish').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const item = (await worldFile(page)).world.objects[0];
    expect(Object.values(item.paintProperties ?? {}).map((p) => p?.style)).toContain('Feathers');
    expect(item.sketch.grid.filter(Boolean)).toHaveLength(400);
});

test('wrap a scarf around a model from a single touch', async ({ page, hasTouch }) => {
    await drawSquare(page);
    for (const step of ['Make 3D', 'Shape', 'Edit details', 'Shape by touch']) {
        await button(page, step).click();
    }
    await button(page, 'More').click();
    await page.getByLabel('Shape gesture').selectOption('Scarf', { timeout: 3000 });
    const model = page.getByLabel('Creation workshop', { exact: true });
    await button(page, 'More').click();
    if (hasTouch) {
        await model.tap();
    }
    else {
        await model.click();
    }
    await expect(button(page, 'Undo')).toBeEnabled();
    await button(page, 'Done').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const item = (await worldFile(page)).world.objects[0];
    const sides = new Set(Object.keys(item.sketch.faceInks ?? {}).map((k) => Number(k) % 6));
    expect(sides).toEqual(new Set([0, 1, 4, 5]));
    expect(item.faceDesign).toBeUndefined();
});

async function startBoot(page: Page) {
    await page.goto('/');
    for (const step of ['Start drawing', 'Draw mine']) {
        await button(page, step).click();
    }
    await drawBoot(page);
}

test('Round already has Soft and Done leaves the shape as the only undo step', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await startBoot(page);
    for (const step of ['Make 3D', 'Shape', 'Change shape', 'Round', 'Use shape', 'Paint', 'Try finishes']) {
        await button(page, step).click();
    }
    await expect(button(page, 'Soft')).toHaveAttribute('aria-pressed', 'true', { timeout: 2000 });
    await button(page, 'Soft').click();
    await expect(page.getByText('Already soft')).toBeVisible();
    await button(page, 'Done').click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Redo')).toBeEnabled();
    await button(page, 'Try finishes').click();
    await expect(button(page, 'Plain')).toHaveAttribute('aria-pressed', 'true');
});

test('hold to compare plain, release or cancel, keep just the red patch and resume painting', async ({ page }) => {
    await startBoot(page);
    for (const step of ['Make 3D', 'Paint', 'Try finishes']) {
        await button(page, step).click();
    }
    await page.getByLabel('Finish colour').selectOption('4', { timeout: 2000 });
    await button(page, 'Magical').click();
    const hold = button(page, 'Hold for plain');
    await hold.focus();
    await page.keyboard.down('Space');
    await expect(page.getByLabel('Plain comparison')).toBeVisible();
    await page.keyboard.up('Space');
    await expect(page.getByLabel('My finish')).toBeVisible();
    const rect = (await hold.boundingBox())!;
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.mouse.down();
    await expect(page.getByLabel('Plain comparison')).toBeVisible();
    await page.mouse.up();
    await expect(page.getByLabel('My finish')).toBeVisible();
    await page.mouse.down();
    await expect(page.getByLabel('Plain comparison')).toBeVisible();
    await hold.dispatchEvent('pointercancel');
    await expect(page.getByLabel('My finish')).toBeVisible();
    await page.mouse.up();
    await button(page, 'Keep finish').click();
    await expect(page.getByLabel('My finish')).toBeHidden();
    await button(page, 'Paint').click();
    await expect(button(page, 'Try finishes')).toBeVisible();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const item = (await worldFile(page)).world.objects[0];
    expect(item.paintProperties).toEqual({ 4: { style: 'Stardust' } });
});

test('Magical spares small marks by default while Full sparkle coats every unlocked colour', async ({ page }) => {
    await startBoot(page);
    for (const step of ['Make 3D', 'Paint', 'Try finishes', 'Magical']) {
        await button(page, step).click();
    }
    await expect(page.getByRole('dialog').getByRole('status')).toHaveText('Small colours kept', { timeout: 2000 });
    await button(page, 'Full sparkle').click();
    await expect(page.getByRole('dialog').getByRole('status')).toHaveCount(0);
    await button(page, 'Magical').click();
    await button(page, 'Keep finish').click();
    await button(page, 'Paint').click();
    await button(page, 'Try finishes').click();
    await expect(page.getByRole('dialog').getByRole('status')).toHaveText('Mixed finishes', { timeout: 2000 });
    await button(page, 'Done').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const item = (await worldFile(page)).world.objects[0];
    expect(item.paintProperties?.[2]?.style).toBe('Stardust');
    expect(item.paintProperties?.[4]).toBeUndefined();
});

test('locked colours cannot be targeted by a finish', async ({ page }) => {
    await startBoot(page);
    for (const step of ['More tools', 'Layers', 'Lock layer', 'Done', 'Make 3D', 'Paint', 'Try finishes']) {
        await button(page, step).click();
    }
    await expect(button(page, 'Full sparkle')).toBeDisabled();
    await expect(page.getByRole('option', { name: /Red · Paint · locked/ })).toBeDisabled();
    await expect(page.getByRole('dialog').getByRole('status')).toContainText('Unlock');
});

test('Magic paint and Try finishes agree on Magical and Full sparkle', async ({ page }) => {
    await drawSquare(page);
    for (const step of ['Make 3D', 'Paint', 'Try finishes', 'Magical', 'Keep finish', 'Paint', 'Magic paint']) {
        await button(page, step).click();
    }
    await expect(button(page, 'Magical')).toHaveAttribute('aria-pressed', 'true', { timeout: 2000 });
    for (const step of ['Full sparkle', 'Keep paint', 'Try finishes']) {
        await button(page, step).click();
    }
    await expect(button(page, 'Full sparkle')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Done').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const item = (await worldFile(page)).world.objects[0];
    expect(Object.values(item.paintProperties ?? {}).map((paint) => paint?.style)).toEqual(['Magical']);
});

test('compare crisp and smooth enamel at dusk on Low and reopen both choices', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Close').click();
    for (const step of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Paint', 'Try finishes']) {
        await button(page, step).click();
    }
    const materials = page.getByLabel('Material finish');
    await expect(materials).toBeInViewport({ ratio: 1, timeout: 2000 });
    const smooth = button(page, 'Smooth edges');
    await smooth.click();
    await expect(button(page, 'Crisp edges')).toBeVisible();
    await button(page, 'Crisp edges').click();
    await expect(button(page, 'Done')).toBeVisible();
    await smooth.click();
    for (const material of ['Clay', 'Painted wood', 'Glass', 'Metal', 'Enamel']) {
        await materials.selectOption(material);
    }
    const preview = page.getByLabel('My finish');
    const day = await preview.screenshot();
    await button(page, 'Dusk').click();
    await expect.poll(async () => day.equals(await preview.screenshot())).toBe(false);
    await page.setViewportSize({ width: 480, height: 320 });
    for (const name of ['Daylight', 'Keep finish', 'Original', 'Crisp edges']) {
        await expect(button(page, name)).toBeInViewport({ ratio: 1 });
    }
    await button(page, 'Keep finish').click();
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    for (const step of ['Paint', 'Try finishes']) {
        await button(page, step).click();
    }
    await expect(button(page, 'Crisp edges')).toBeVisible();
    await expect(materials).toHaveValue('Enamel');
});

test('shiny materials leave the dark outline and small eye untouched on a trout', async ({ page }) => {
    await page.goto('/');
    for (const step of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Paint', 'Try finishes']) {
        await button(page, step).click();
    }
    const material = page.getByLabel('Material finish');
    for (const name of ['Glass', 'Metal']) {
        await material.selectOption(name);
        await expect(page.getByText('Main colour only')).toBeVisible({ timeout: 1500 });
    }
    for (const step of ['Keep finish', 'Place in world', 'Place']) {
        await button(page, step).click();
    }
    const item = (await worldFile(page)).world.objects[0];
    expect(item.paintProperties).toEqual({ '3': { style: 'Metal' } });
});
