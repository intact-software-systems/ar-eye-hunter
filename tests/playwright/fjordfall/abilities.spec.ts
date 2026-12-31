import { expect, test } from '@playwright/test';
import { button, picture, place, worldFile } from './studio-controls.ts';

test('a car can keep Float after a trial then choose a real water home', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    for (const action of ['Drive', 'Keep ability', 'Float', 'Try Float', 'Keep ability']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Move to water')).toBeVisible({ timeout: 2000 });
    await button(page, 'Move to water').click();
    await expect(button(page, 'Next water spot')).toBeVisible();
    await button(page, 'Cancel').click();
    await button(page, 'Move to water').click();
    await button(page, 'Move here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Build tools').click();
    await expect(button(page, 'Reposition')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ abilities: { enabled: ['Drive', 'Float'] } }]);
    expect(world.objects[0].z).toBeLessThan(-6);
    expect(world.objects[0].z).toBeGreaterThan(-22);
});

test('a dry world blocks a Float move until another spot is chosen', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Choose world', 'Blank world', 'Ideas', 'Use starter']) {
        await button(page, action).click();
    }
    await place(page);
    for (const action of ['Float', 'Keep ability', 'Move to water']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Move here')).toBeDisabled();
    await expect.soft(page.getByText(/No clear water within 24 m. Looks dry/)).toBeVisible({ timeout: 2000 });
    await expect(button(page, 'Keep original spot')).toBeVisible({ timeout: 2000 });
    await button(page, 'Keep original spot').click();
    await expect(button(page, 'Move to water')).toBeVisible();
});

test('reopening Float keeps Try above Remove and leaves the original on land after Cancel', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    for (const action of ['Float', 'Keep ability', 'Float']) {
        await button(page, action).click();
    }
    const trial = await button(page, 'Try Float').boundingBox();
    const remove = await button(page, 'Remove ability').boundingBox();
    expect(remove!.y).toBeGreaterThanOrEqual(trial!.y + trial!.height);
    await button(page, 'Close settings').click();
    await button(page, 'Move to water').click();
    await button(page, 'Cancel').click();
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ abilities: { enabled: ['Float'] } }]);
    expect(world.objects[0].z).toBeGreaterThan(-6);
});

test('try, go back, keep and undo', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await picture(page, 'abilities');
    await button(page, 'Drive').click();
    await button(page, 'Try Drive').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await picture(page, 'testing');
    await button(page, 'Back').click();
    await button(page, 'Try Drive').click();
    await button(page, 'Keep ability').click();
    await expect(button(page, 'Drive')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Undo').click();
    await expect(button(page, 'Drive')).toHaveAttribute('aria-pressed', 'false');
});

test('audition a sound without saving it, then launch, change camera and land', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Play sound').click();
    await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Chime');
    await button(page, 'Listen to Chime').click();
    await button(page, 'Close settings').click();
    await expect(button(page, 'Play sound')).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Fly').click();
    await button(page, 'Try Fly').click();
    await expect(page.getByText(/R or Up.*Q or Down/)).toBeVisible({ timeout: 1500 });
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await page.keyboard.down('r');
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await page.keyboard.up('r');
    await button(page, 'Camera').click();
    await page.keyboard.down('q');
    await expect(page.getByText('0 km/h', { exact: true })).toBeVisible();
    await page.keyboard.up('q');
    await page.keyboard.up('w');
    await button(page, 'Back').click();
    await button(page, 'Close settings').click();
    await expect(button(page, 'Fly')).toHaveAttribute('aria-pressed', 'false');
});
