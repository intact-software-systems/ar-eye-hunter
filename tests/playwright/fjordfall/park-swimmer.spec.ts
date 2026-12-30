import { expect, test } from '@playwright/test';
import { button, picture, worldFile } from './studio-controls.ts';

test('park the swimmer in the 3D lake, cancel a drag and confirm only the chosen spot', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago'
        ]
    ) {
        await button(page, name).click();
    }
    const view = page.getByLabel('Move fish in water');
    await expect(view).toBeVisible();
    await button(page, 'Position').click();
    const position = page.getByLabel('Release position');
    const original = await position.innerText();
    const area = (await view.boundingBox())!;
    const near = { x: area.width / 2 + area.height * .13, y: area.height / 2 };
    await view.click({ position: near });
    await expect(position).toContainText('14.5,');
    await button(page, 'Undo placement').click();
    await expect(position).toHaveText(original);
    await page.mouse.move(area.x + area.width / 2, area.y + near.y);
    await page.mouse.down();
    await page.mouse.move(area.x + near.x, area.y + near.y, { steps: 4 });
    await expect(position).toHaveText(original);
    await picture(page, 'moving');
    await view.press('Escape');
    await page.mouse.up();
    await expect(position).toHaveText(original);
    await page.mouse.move(area.x + area.width / 2, area.y + near.y);
    await page.mouse.down();
    await page.mouse.move(area.x + near.x, area.y + near.y, { steps: 4 });
    await page.mouse.up();
    await expect(position).toContainText('14.5,');
    await view.press('ArrowLeft');
    await expect(view).toBeFocused();
    await expect(position).toContainText('13.5,');
    await button(page, 'Release fish').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].x).toBe(13.5);
});

test('try a dive before committing and undo just the newly released fish from shore', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago'
        ]
    ) {
        await button(page, name).click();
    }
    await button(page, 'Try a dive').click();
    await expect(page.getByText(/Depth 0.32 m/)).toBeVisible();
    await button(page, 'Release fish').click();
    await expect(button(page, 'Undo swim')).toBeEnabled();
    await picture(page, 'undo');
    await button(page, 'Undo swim').click();
    expect((await worldFile(page)).world.objects).toEqual([]);
    await button(page, 'Close').click();
    await button(page, 'Redo').click();
    expect((await worldFile(page)).world.objects[0].swim?.route[0].depth).toBe(.32);
});

test('keep dive and confirmation within reach while rotating the placement preview', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim', 'Choose world', 'Archipelago']) {
        await button(page, name).click();
    }
    for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }, { width: 844, height: 390 }]) {
        await page.setViewportSize(viewport);
        await expect(page.getByLabel('Move fish in water')).toBeInViewport({ ratio: .99 });
        for (const name of ['Pause preview', 'Try a dive', 'Set swim path', 'Release fish']) {
            const action = button(page, name);
            await expect(action).toBeInViewport({ ratio: .99 });
            const box = (await action.boundingBox())!;
            expect(box.height).toBeGreaterThanOrEqual(44);
            expect(
                await action.evaluate((button) => {
                    const { left, top, width, height } = button.getBoundingClientRect();
                    return button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
                }),
                name
            ).toBe(true);
        }
        await picture(page, 'lake-' + viewport.width);
    }
});

test('leave the dry original alone when cancelling or accepting an editable pond', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim', 'Make a pond']) {
        await button(page, name).click();
    }
    await expect(page.getByText(/Preview · My pond ·/)).toBeVisible();
    await picture(page, 'pond');
    await button(page, 'Cancel').click();
    const before = (await worldFile(page)).world;
    expect(before.objects).toEqual([]);
    await expect(button(page, 'My pond · 0 objects')).toHaveCount(0);
    await button(page, 'Close').click();
    for (const name of ['Play in world', 'Swim', 'Make a pond', 'Release fish', 'Edit world']) {
        await button(page, name).click();
    }
    const pond = (await worldFile(page)).world;
    expect(pond.name).toBe('My pond');
    expect(pond.id).not.toBe(before.id);
    expect(pond.terrain?.edits['0,-4,0']).toBe('Water');
    expect(pond.objects[0].swim?.mode).toBe('Free swim');
    await button(page, 'Fjordfall · 0 objects').click();
    expect((await worldFile(page)).world).toEqual(before);
});
