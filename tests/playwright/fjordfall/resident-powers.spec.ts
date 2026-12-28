import { expect, test } from '@playwright/test';

import { button, drawSquare, place, worldFile } from './studio-controls.ts';

for (const source of ['selection', 'library', 'Home after reload']) {
    test('open Powers on this resident directly from ' + source, async ({ page }) => {
        await drawSquare(page);
        await place(page);
        const before = (await worldFile(page)).world.objects;
        if (source === 'selection') {
            await button(page, 'Close').click();
            await button(page, 'Powers').click({ timeout: 2000 });
        }
        else {
            if (source === 'Home after reload') {
                await page.goto('/');
                await page.reload();
                await button(page, 'My library').click();
            }
            else {
                await page.getByText('My library', { exact: true }).click();
            }
            await button(page, 'Powers in Fjordfall').click({ timeout: 2000 });
        }
        await expect(button(page, 'Stay')).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Swim').click();
        await button(page, 'Choose water').click();
        await button(page, 'Move here').click();
        await expect(button(page, 'Saved')).toBeVisible();
        expect((await worldFile(page)).world.objects).toMatchObject([{
            id: before[0].id,
            swim: { mode: 'Free swim' }
        }]);
    });
}

test('copy and delete are deliberate choices behind More, cancelling a copy leaves the original', async ({ page }) => {
    await drawSquare(page);
    await place(page);
    await button(page, 'Shape').click();
    await expect(button(page, 'Delete')).toBeHidden({ timeout: 1200 });
    await page.getByText('More actions', { exact: true }).click();
    await button(page, 'Make a copy').click();
    await button(page, 'Cancel').click();
    expect((await worldFile(page)).world.objects).toMatchObject([{ name: 'Creation 1' }]);
});
