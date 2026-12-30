import { expect, test } from '@playwright/test';

import { holdWorldSave } from './hold-world-save.ts';
import { button, worldFile } from './studio-controls.ts';

test('Powers points to swimming and the trout highlights Swim now in the starting fjord', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Powers']) {
        await button(page, name).click();
    }
    const life = button(page, 'Play in world');
    await expect(life).toHaveClass(/primary/);
    await expect(life.locator('small')).toHaveCSS(
        'color',
        await life.evaluate((button) => getComputedStyle(button).color)
    );
    await expect(button(page, 'Choose spot')).not.toHaveClass(/primary/);
    await expect.soft(life).toContainText('Preview moves', { useInnerText: true, timeout: 2000 });
    await expect.soft(life).toHaveAccessibleDescription(/Preview.*Swim.*Fly.*Drive/, { timeout: 2000 });
    await expect(button(page, 'Test as is')).toBeVisible({ timeout: 2000 });
    await life.click();
    const swim = button(page, 'Swim now');
    await expect(swim).toBeEnabled();
    await expect(swim).toHaveCSS('background-color', 'rgb(96, 237, 195)', { timeout: 2000 });
    await expect(button(page, 'Fly now')).not.toHaveCSS('background-color', 'rgb(96, 237, 195)');
    await expect(swim).not.toHaveAccessibleDescription(/wings/i);
    await expect(swim).toHaveAccessibleDescription(/automatically.*editable copy.*Fjordfall/i);
    await expect(button(page, 'Fly now')).toHaveAccessibleDescription(/removable wings/i);
    const customise = page.getByRole('group', { name: 'Customise' });
    await expect(customise).toHaveAccessibleDescription(/preview/i);
    await customise.getByRole('button', { name: 'Fly', exact: true }).click();
    await expect(page.getByText('Fly preview', { exact: true })).toBeVisible();
    await button(page, 'Cancel').click();
    await life.click();
    await swim.click();
    await expect(button(page, 'Dive')).toBeVisible();
    await button(page, 'Edit world').click();
    await page.reload();
    expect((await worldFile(page)).world.objects).toMatchObject([{ swim: { mode: 'Free swim' } }]);
});

test('a car can still swim without a swimming recommendation', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Car', 'Use starter', 'Make 3D', 'Play in world']) {
        await button(page, name).click();
    }
    const swim = button(page, 'Swim now');
    await expect(swim).toBeEnabled();
    await expect(swim).not.toHaveCSS('background-color', 'rgb(96, 237, 195)');
    await expect(button(page, 'Drive now')).toBeEnabled();
});

test('a car can swim but Drive now never shows a swimming preview while saving', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    for (
        const name of ['Choose world', 'Archipelago', 'Draw', 'Ideas', 'Car', 'Use starter', 'Make 3D', 'Play in world']
    ) {
        await button(page, name).click();
    }
    await button(page, 'See preview').click();
    await expect(page.getByText(/Swimming copy/)).toBeVisible();
    await page.evaluate(holdWorldSave, false);
    await button(page, 'Drive now').click();
    await expect(page.getByRole('dialog').getByText(/Saving copy for launch/)).toBeVisible();
    await expect(page.getByText(/Swimming copy/)).toHaveCount(0, { timeout: 1200 });
    await expect(page.getByRole('dialog').locator('.saving-drawing svg path').first()).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world.objects).toMatchObject([{ abilities: { enabled: ['Drive'] } }]);
});

for (const move of ['Drive', 'Walk', 'Crawl', 'Swim']) {
    test(move + ' now gives control of one editable copy', async ({ page, hasTouch }) => {
        if (move === 'Walk' || move === 'Crawl') {
            await page.setViewportSize(move === 'Walk' ? { width: 320, height: 568 } : { width: 568, height: 320 });
        }
        await page.goto('/');
        for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', move + ' now']) {
            const control = button(page, name);
            if (name === move + ' now') {
                for (const action of ['Fly now', 'Drive now', 'Walk now', 'Crawl now', 'Swim now']) {
                    await expect(button(page, action)).toBeInViewport({ ratio: 1 });
                }
                await expect(control).toHaveAccessibleDescription(
                    /editable copy.*Fjordfall/i
                );
            }
            if (hasTouch) {
                await control.tap();
            }
            else {
                await control.click();
            }
        }
        await expect(button(page, move === 'Swim' ? 'Dive' : 'Exit Creation 1')).toBeVisible();
        await button(page, 'Map').click();
        await page.getByLabel('World map').press('Shift+ArrowUp');
        await button(page, 'Guide me').click();
        const directions = page.getByLabel('Waypoint directions');
        const start = await directions.innerText();
        await page.keyboard.down('w');
        await expect(directions).not.toHaveText(start);
        await page.keyboard.up('w');
        await button(page, 'Edit world').click();
        const { world } = await worldFile(page);
        expect(world.objects).toHaveLength(1);
        const [copy] = world.objects;
        if (move === 'Swim') {
            expect(copy.swim).toBeDefined();
        }
        else {
            expect(copy.abilities?.enabled).toContain('Drive');
            expect(copy.travelDesign?.gait?.kind).toBe(move === 'Drive' ? undefined : move);
            expect(copy.sketch.grid).toEqual(world.sketch.grid);
        }
    });
}

test('dry land explains why Swim now needs a new Archipelago', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    for (const name of ['Choose world', 'Blank world', 'Ideas', 'Use starter', 'Make 3D', 'Play in world']) {
        await button(page, name).click();
    }
    const swim = button(page, 'Swim in new Archipelago');
    await expect(swim).toHaveAccessibleDescription(/water.*editable copy.*new.*Archipelago/i);
    await expect(button(page, 'Step ashore in new Archipelago')).toHaveAccessibleDescription(
        /^Automatically place an editable copy in a new world · Archipelago$/,
        { timeout: 2500 }
    );
    await swim.click();
    await expect(button(page, 'Dive')).toBeVisible();
    await button(page, 'Return to shore').click();
    await expect(button(page, 'Become fish')).toBeVisible();
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world.terrain?.landscape).toBe('Archipelago');
});

test('Drive blocks quick swimming and points to Abilities', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Drive',
            'Save design',
            'Play in world'
        ]
    ) {
        await button(page, name).click();
    }

    const moves = page.getByRole('group', { name: 'Play now' });
    await expect(moves).toContainText(/Swim.*Drive.*Abilities/i);
    await expect(moves).not.toContainText(/check water/i);
    await expect(button(page, 'Swim now')).toHaveCount(0);
    await expect(button(page, 'Drive now')).toBeEnabled();
});

test('Build directs a swimmer to the movement switch before trying to keep flight', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim now']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Dive')).toBeVisible();
    await button(page, 'Edit world').click();
    if (!await button(page, 'Edit creation').isVisible()) {
        await button(page, 'Creation 1').click();
    }
    await button(page, 'Abilities').click();
    await button(page, 'Fly').click();
    await expect(page.getByText('To switch from Swim, choose Edit creation → Powers → Fly.')).toBeVisible();
    await expect(button(page, 'Keep ability')).toBeDisabled();
    for (const name of ['Edit creation', 'Powers', 'Fly']) {
        await button(page, name).click();
    }
    await button(page, 'Switch to Fly').click();
    await expect(button(page, 'Choose air')).toBeVisible();
    await button(page, 'Choose air').click();
    await expect(button(page, 'Move here')).toBeEnabled();
    await button(page, 'Move here').click();
    await expect(button(page, 'Move here')).toHaveCount(0);
    expect((await worldFile(page)).world.objects).toMatchObject([{ height: 4, abilities: { enabled: ['Fly'] } }]);
});
