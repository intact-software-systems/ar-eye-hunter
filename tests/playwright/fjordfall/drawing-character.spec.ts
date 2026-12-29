import { expect, test } from '@playwright/test';
import { button, drawSquare, worldFile } from './studio-controls.ts';

test('try jelly on the body without obscuring the painted eye', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Paint', 'Try finishes']) {
        await button(page, name).click();
    }
    const material = page.getByLabel('Material finish');
    await material.selectOption({ label: 'Feathers' }, { timeout: 2000 });
    await expect(button(page, 'Wild')).toHaveAttribute('aria-pressed', 'true');
    await material.selectOption({ label: 'Jelly' });
    await expect(page.getByText('Main colour only')).toBeVisible();
    for (const name of ['Dusk', 'Turn around', 'Keep finish', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    const item = (await worldFile(page)).world.objects[0];
    const painted = Object.entries(item.paintProperties ?? {}).filter(([, paint]) => paint?.style === 'Jelly');
    expect(painted).toHaveLength(1);
    expect(item.sketch.grid.filter((ink) => ink === Number(painted[0][0])).length).toBeGreaterThan(25);
});

test('point at both sides of a still face preview to guide the butterfly without changing the drawing', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await drawSquare(page);
    for (const name of ['Make 3D', 'Bring to life', 'Face']) {
        await button(page, name).click();
    }
    const preview = page.getByLabel('Face preview');
    await expect(preview).toBeVisible();
    const { x, y, width, height } = (await preview.boundingBox())!;
    await preview.click({ position: { x: width * .15, y: height * .5 } });
    await expect(page.getByText('Butterfly left')).toBeVisible({ timeout: 2000 });
    // Exclude the status caption so only a change to the 3D scene counts.
    const clip = { x, y, width, height: height * .82 };
    const left = await page.screenshot({ clip });
    await preview.click({ position: { x: width * .85, y: height * .5 } });
    await expect(page.getByText('Butterfly right')).toBeVisible();
    await expect.poll(async () => (await page.screenshot({ clip })).equals(left)).toBe(false);
    await preview.click({ position: { x: width * .85, y: height * .5 } });
    await expect(page.getByText('Tap to guide the butterfly')).toBeVisible();
    await page.getByRole('group', { name: /Guide butterfly/ }).press('ArrowLeft');
    await expect(page.getByText('Butterfly left')).toBeVisible();
    await button(page, 'Cancel').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    expect((await worldFile(page)).world.objects[0].faceDesign).toBeUndefined();
});
