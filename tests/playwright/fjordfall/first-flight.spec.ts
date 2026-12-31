import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { holdWorldSave } from './hold-world-save.ts';
import { button, picture, worldFile } from './studio-controls.ts';

async function choose(page: Page, ...actions: string[]) {
    for (const action of actions) {
        await button(page, action).click();
    }
}

test('fly an editable copy in five actions and return to the original drawing', async ({ page, hasTouch }) => {
    await page.goto('/');
    const flight = button(page, 'Fly now');
    for (
        const control of [
            button(page, 'Start drawing'),
            page.getByLabel('Drawing canvas'),
            button(page, 'Make 3D'),
            button(page, 'Play in world'),
            flight
        ]
    ) {
        await expect(control).toBeInViewport({ ratio: 1 });
        if (control === flight) {
            await expect(control).toHaveAccessibleDescription(/copy.*Fjordfall/i);
        }
        if (hasTouch) {
            await control.tap();
        }
        else {
            await control.click();
        }
    }
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await page.keyboard.up('w');

    await choose(page, 'Edit world');
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    const [copy] = world.objects;
    expect(copy.travelDesign?.wings).toBeDefined();
    expect(copy.sketch.grid.filter(Boolean)).toHaveLength(1);
    expect(copy.sketch.grid).toEqual(world.sketch.grid);
    await choose(page, 'Close', 'Creation 1', 'Fly', 'Remove wings', 'Keep ability');
    await expect(button(page, 'Saved')).toBeVisible();
    const edited = (await worldFile(page)).world.objects[0];
    expect(edited.id).toBe(copy.id);
    expect(edited.abilities?.enabled).toContain('Fly');
    expect(edited.travelDesign?.wings).toBeUndefined();
    await choose(page, 'Close', 'Create');
    await expect(page.getByLabel('Object name')).toBeEditable();
});

test('offer a new Sky Islands world when the current world has a game', async ({ page }) => {
    await page.goto('/#studio');
    await choose(page, 'Build', 'Games', 'Create game');
    await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
    await choose(page, 'Ideas', 'Use starter', 'Make 3D');
    const original = (await worldFile(page)).world;
    expect(original.game).toBeDefined();
    await choose(page, 'Close', 'Play in world');
    const flight = button(page, 'Fly in new Sky Islands');
    await expect(flight).toHaveText('Fly in new Sky Islands');
    await expect(flight).toHaveAccessibleDescription(/copy.*new.*Sky Islands/i);
    await flight.click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.id).not.toBe(original.id);
    expect(world.terrain?.landscape).toBe('Sky Islands');
    expect(world.objects[0].travelDesign?.wings).toBeDefined();
    expect(world.game).toBeUndefined();
});

for (const remove of [true, false]) {
    test('Fly now respects ' + (remove ? 'removed wings' : 'custom tint') + ' during a slow save', async ({ page }) => {
        await page.setViewportSize(remove ? { width: 320, height: 568 } : { width: 568, height: 320 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/#studio');
        await choose(
            page,
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Fly',
            remove ? 'Remove wings' : 'Berry'
        );
        await choose(page, 'Save design', 'Play in world');
        const fly = button(page, 'Fly now');
        await expect(fly).toBeInViewport({ ratio: 1 });
        await expect(fly).toBeEnabled();
        await picture(page, 'flight-offer');
        await expect(button(page, 'See preview')).toBeInViewport({ ratio: 1, timeout: 1500 });
        await page.evaluate(holdWorldSave, false);
        await fly.press('Enter');
        await page.keyboard.press('Enter');
        await page.keyboard.press('Escape');
        await expect(page.locator('dialog[open]')).toBeVisible();
        await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
        await choose(page, 'Edit world');
        const { world } = await worldFile(page);
        expect(world.objects).toHaveLength(1);
        expect(world.objects[0].travelDesign?.wings?.tint).toBe(remove ? undefined : 0xff3399);
    });
}
