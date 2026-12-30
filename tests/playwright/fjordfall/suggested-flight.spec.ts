import { expect, test } from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import { holdWorldSave } from './hold-world-save.ts';
import { button, worldFile } from './studio-controls.ts';
import { textContrast } from './text-contrast.ts';

test('fly a starter copy from Home in six taps with the destination visible', async ({ page, hasTouch }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const flight = page.getByRole('button', { name: /Save & fly copy.*Fjordfall/i });
    for (
        const control of [
            button(page, 'Start drawing'),
            button(page, 'Ideas'),
            button(page, 'Use starter'),
            button(page, 'Make 3D'),
            button(page, 'Powers'),
            flight
        ]
    ) {
        await expect(control).toBeInViewport({ ratio: 1 });
        if (control === flight) {
            await expect(control.getByRole('img', { name: 'Drawing' })).toBeInViewport({ timeout: 1400 });
            const moves = button(page, 'Play in world');
            expect(await moves.evaluate(textContrast)).toBeGreaterThanOrEqual(4.5);
            await expect(control).toContainText('Fjordfall');
            await expect(control).toHaveAccessibleDescription(/editable copy.*removable wings/i);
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
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].travelDesign?.wings).toBeDefined();
    expect(world.objects[0].sketch.grid).toEqual(world.sketch.grid);
    await button(page, 'Close').click();
    await button(page, 'Create').click();
    await expect(button(page, 'Play in world')).toBeVisible();
    await expect(flight).toHaveCount(0);
});

test('a failed suggestion leaves the original and one explicit retry flies once', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Powers']) {
        await button(page, name).click();
    }
    const original = (await worldFile(page)).world;
    await button(page, 'Close').click();
    const flight = page.getByRole('button', { name: /Save & fly copy.*Fjordfall/i });
    await expect(flight).toBeEnabled();
    await failDatabaseOpen(page, 'fjordfall', 'once');
    await flight.click();
    await expect(page.getByText(/could not save/i)).toBeVisible();
    expect((await worldFile(page)).world).toEqual(original);
    await button(page, 'Close').click();
    await page.evaluate(holdWorldSave, false);
    await flight.press('Enter');
    await expect(flight).toBeDisabled();
    await page.keyboard.press('Enter');
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.id).toBe(original.id);
    expect(world.sketch).toEqual(original.sketch);
    expect(world.objects).toHaveLength(1);
});

test('the flight suggestion leaves editing and preview controls reachable in landscape', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Powers']) {
        await button(page, name).click();
    }
    for (const [width, height] of [[844, 390], [568, 320], [667, 375], [740, 360], [915, 412], [932, 430]]) {
        await page.setViewportSize({ width, height });
        const flight = page.getByRole('button', { name: /Save & fly copy.*Fjordfall/i });
        const tools = ['Powers', 'Test as is', 'Place in world', 'Play in world'].map((name) => button(page, name));
        for (const tool of [flight, ...tools]) {
            await expect(tool).toBeInViewport({ ratio: 1 });
            expect(await tool.evaluate(hasClearTarget), width + ' ' + await tool.innerText()).toBe(true);
        }
    }
});

function hasClearTarget(control: Element) {
    const { left, right, top, bottom, width, height } = control.getBoundingClientRect();
    if (Math.min(width, height) < 44) {
        return false;
    }
    for (const x of [left + 5, left + width / 2, right - 5]) {
        for (const y of [top + 5, top + height / 2, bottom - 5]) {
            if (!control.contains(document.elementFromPoint(x, y))) {
                return false;
            }
        }
    }
    return true;
}

test('a fresh hand drawing qualifies until the draft changes', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Powers').click();
    const flight = page.getByRole('button', { name: /Save & fly copy.*Fjordfall/i });
    await expect(flight).toBeEnabled();
    await page.getByLabel('Object name').fill('Pip');
    await page.getByLabel('Object name').press('Enter');
    await expect(flight).toHaveCount(0);
    await button(page, 'Draw').click();
    await button(page, 'More tools').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Play in world')).toBeVisible();
    await expect(flight).toHaveCount(0);
});
