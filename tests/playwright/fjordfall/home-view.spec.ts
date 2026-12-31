import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    worldFile
} from './studio-controls.ts';

test('a world keeps its own landmark and private portrait offline, even beside a namesake', async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (
        const name of [
            'More tools',
            'Pose',
            'Save to album',
            'Back to editing',
            'Keep movement',
            'Choose spot',
            'Place here'
        ]
    ) {
        await button(page, name).click();
    }
    const { world } = await worldFile(page);
    await button(page, 'Home').click();
    const edit = button(page, 'My view of home');
    const resume = button(page, 'Continue');
    await picture(page, 'before-choice');
    await expect(edit).toBeInViewport({ ratio: 1, timeout: 2500 });
    await edit.click();
    const landmark = world.objects[0].name;
    await button(page, landmark).click();
    await button(page, 'Postcard 1').click();
    await picture(page, 'choose');
    await button(page, 'Use on Continue').click();
    await expect(resume).toContainText(landmark);
    await expect(resume.getByRole('img')).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(edit).toBeInViewport({ ratio: 1 });
    await expect(resume).toBeInViewport({ ratio: 1 });
    await picture(page, 'portrait-landscape');
    await page.setViewportSize({ width: 320, height: 568 });
    await resume.click();
    expect((await worldFile(page)).world).toEqual(world);
    await button(page, 'New world').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Worlds').click();
    const title = page.getByRole('textbox', { name: 'Name', exact: true });
    await title.fill(world.name);
    await title.blur();
    await button(page, 'Home').click();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const projects = page.getByRole('region', { name: 'Recent projects' }).getByRole('button');
    await expect(projects).toHaveCount(1);
    await expect(projects.getByAltText('Home portrait')).toBeVisible();
    await expect(resume.getByAltText('Home portrait')).toHaveCount(0);
    await expect(resume).not.toContainText(landmark);
    await picture(page, 'namesakes');
    for (
        const name of [
            'Continue',
            'More tools',
            'Pose',
            'My Fjordfall Album',
            'Delete postcard',
            'Confirm delete',
            'Back to editing',
            'Back to drawing',
            'Worlds',
            'Home'
        ]
    ) {
        await button(page, name).click();
    }
    await projects.click();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await expect(resume).toContainText(landmark);
    await expect(resume.getByAltText('Home portrait')).toHaveCount(0);
    await expect(resume.locator('svg')).toBeInViewport({ ratio: 1 });
    await picture(page, 'fallback');
    await edit.click();
    await button(page, 'Automatic').click();
    await button(page, 'Use on Continue').click();
    await expect(resume).not.toContainText(landmark);
});

test('Continue shows the unfinished trout instead of the world portrait and landmark', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'Colour #cc4144').click();
    await page.getByLabel('Drawing canvas').click();
    for (
        const name of [
            'More tools',
            'Pose',
            'Save to album',
            'Back to editing',
            'Keep movement',
            'Choose spot',
            'Place here',
            'Home screen',
            'My view of home',
            'Creation 1',
            'Postcard 1',
            'Use on Continue'
        ]
    ) {
        await button(page, name).click();
    }
    const resume = button(page, 'Continue');
    await expect(resume.getByAltText('Home portrait')).toBeVisible();
    for (const name of ['Continue', 'Draw another', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }
    const title = page.getByLabel('Object name', { exact: true });
    await title.fill('Ripple');
    await title.blur();
    await button(page, 'Choose spot').click();
    await button(page, 'Home screen').click();
    await page.reload();
    await expect(button(page, 'My view of home')).toBeEnabled();
    await expect(resume).toHaveAccessibleDescription('Choose spot · Fjordfall · Ripple');
    await expect.soft(resume.locator('svg path[fill="#f56726"]')).toBeVisible({ timeout: 2500 });
    await resume.click();
    await expect(page.getByText('Place Ripple')).toBeVisible();
    await button(page, 'Cancel').click();
    await button(page, 'Home screen').click();
    await expect(button(page, 'My view of home')).toBeEnabled();
    await expect.soft(resume).toHaveAccessibleDescription('Workshop · Fjordfall · Ripple');
    await expect.soft(resume.locator('svg path[fill="#f56726"]')).toBeVisible();
    await resume.click();
    expect((await worldFile(page)).world.objects).toMatchObject([{ name: 'Creation 1' }]);
});

test('a missing landmark falls back to the world and a fresh choice', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Choose spot',
            'Place here',
            'Worlds',
            'Home',
            'My view of home',
            'Creation 1',
            'Use on Continue'
        ]
    ) {
        await button(page, name).click();
    }
    const resume = button(page, 'Continue');
    await expect(resume).toContainText('Creation 1');
    await resume.click();
    await button(page, 'Build tools').click();
    await button(page, 'Shape').click();
    await page.getByText('More actions', { exact: true }).click();
    await button(page, 'Delete').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await button(page, 'My view of home').click();
    await expect(button(page, 'Automatic')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Close').click();
    await expect(resume).not.toContainText('Creation 1');
    await expect(resume).toBeEnabled();
});

test('an unavailable album cannot erase a portrait while changing the landmark', async ({ page }) => {
    await page.addInitScript(() => {
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (name, version) {
            if (name.includes('fjordfall-album')) {
                throw Error('Unavailable');
            }
            return open.call(this, name, version);
        };
    });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Worlds', 'Home', 'My view of home']) {
        await button(page, name).click();
    }
    await expect(page.getByRole('alert')).toContainText('Cannot access this album');
    await expect(button(page, 'Use on Continue')).toBeDisabled({ timeout: 1500 });
    await button(page, 'Close').click();
    await expect(button(page, 'Continue')).toBeEnabled();
});

test('opening the editor retries a portrait the home screen could not load', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'More tools',
            'Pose',
            'Save to album',
            'Back to editing',
            'Back to drawing',
            'Worlds',
            'Home',
            'My view of home',
            'Postcard 1',
            'Use on Continue'
        ]
    ) {
        await button(page, name).click();
    }
    const resume = button(page, 'Continue');
    await expect.soft(resume).toContainText('Your drawing', { timeout: 2000 });
    await expect.soft(resume.locator('svg path[fill="#f56726"]')).toBeVisible({ timeout: 2000 });
    await page.addInitScript(() => {
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (name, version) {
            if (name.includes('fjordfall-album')) {
                IDBFactory.prototype.open = open;
                throw Error('Unavailable once');
            }
            return open.call(this, name, version);
        };
    });
    await page.reload();
    await button(page, 'My view of home').click();
    await expect(button(page, 'Postcard 1')).toHaveAttribute('aria-pressed', 'true', { timeout: 2500 });
    await button(page, 'Use on Continue').click();
    await expect(resume.getByAltText('Home portrait')).toHaveCount(0);
    await resume.click();
    for (const name of ['Make 3D', 'Choose spot', 'Place here', 'Home screen']) {
        await button(page, name).click();
    }
    await expect(resume.getByAltText('Home portrait')).toBeVisible();
});
