import { expect, test } from '@playwright/test';

import { button, picture, worldFile } from './studio-controls.ts';

test('compare toy finishes in daylight without repainting the drawing', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Shape', 'Smooth', 'Hide tools']) {
        await button(page, name).click();
    }
    await picture(page, 'studio');
    for (const name of ['Paint', 'Magic paint']) {
        await button(page, name).click();
    }
    await page.getByLabel('Paint colour').selectOption({ label: 'Orange · Paint' });
    const model = page.getByLabel('Magic paint preview');
    const frames: Buffer[] = [];
    for (const name of ['Clay', 'Plush', 'Toy plastic', 'Porcelain']) {
        const choice = button(page, name);
        await expect(choice).toBeVisible({ timeout: 2000 });
        await choice.click();
        await expect(choice).toHaveAttribute('aria-pressed', 'true');
        const frame = await model.screenshot({ path: test.info().outputPath(name + '.png') });
        expect(frames.some((prior) => prior.equals(frame))).toBe(false);
        frames.push(frame);
    }
    await picture(page, 'porcelain');
    for (const name of ['Keep paint', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    const { world } = await worldFile(page);
    const item = world.objects[0];
    expect(item.paintProperties?.[3]).toMatchObject({ style: 'Clay', gloss: 85, reflection: 18, transparency: 0 });
    expect(item.sketch.overrides).toEqual({});
    expect(item.surface).toBe('Smooth');
});

test('a glaze keeps translucent water paint', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Paint', 'Magic paint']) {
        await button(page, name).click();
    }
    await page.getByLabel('Paint colour').selectOption({ label: 'Orange · Paint' });
    for (const name of ['Tide', 'Toy plastic', 'Keep paint', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    const item = (await worldFile(page)).world.objects[0];
    expect(item.surfaceEffects?.[3]).toBe('Water');
    expect(item.paintProperties?.[3]).toMatchObject({ style: 'Polished', gloss: 62, reflection: 6, transparency: 16 });
});
