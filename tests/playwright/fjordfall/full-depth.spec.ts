import { expect, test } from '@playwright/test';
import { drawRecipe } from '../../../apps/fjordfall/audit/draw-recipe.ts';
import { drawings } from '../../../apps/fjordfall/audit/mine/drawings.ts';
import { button, worldFile } from './studio-controls.ts';

for (const subject of ['octopus', 'robot']) {
    test('preview and keep a keyboard shape edit on the challenge ' + subject, async ({ page, context }) => {
        await page.goto('/');
        await button(page, 'Start drawing').click();
        await button(page, 'Draw mine').click();
        await drawRecipe(page, subject, drawings[subject]);
        await button(page, 'Make 3D').click();
        await page.getByLabel('Creation workshop', { exact: true }).waitFor();
        if (await button(page, 'Use shape').isVisible()) {
            await button(page, 'Use shape').click();
        }
        await button(page, 'Place in world').click();
        await button(page, 'Place').click();
        const before = (await worldFile(page)).world;
        for (const label of ['Close', 'Enter world', 'Actions for Creation 1', 'Shape']) {
            await button(page, label).click();
        }
        await page.getByLabel('Touch model').press('ArrowUp');
        if (subject === 'octopus' || await button(page, 'Try inward').isVisible()) {
            await expect(button(page, 'Keep edit')).toBeDisabled();
            await button(page, 'Try inward').click({ timeout: 2500 });
            await expect(page.getByRole('dialog')).toContainText('Push 1');
        }
        await expect(button(page, 'Keep edit')).toBeEnabled();
        await button(page, 'Keep edit').click();
        await button(page, 'Edit world').click();
        const after = (await worldFile(page)).world;
        expect(after.objects[0].sketch).not.toEqual(before.objects[0].sketch);
        expect({ ...after.objects[0], sketch: before.objects[0].sketch }).toEqual(before.objects[0]);
        await page.evaluate(async () => {
            await navigator.serviceWorker.ready;
        });
        await context.setOffline(true);
        await page.reload();
        expect((await worldFile(page)).world).toEqual(after);
    });
}
