import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { failDatabaseOpen } from './fail-database-open.ts';
import { button, worldFile } from './studio-controls.ts';

async function tap(page: Page, ...steps: string[]) {
    for (const label of steps) {
        await button(page, label).click({ timeout: 3600 });
    }
}

test('start a second drawing from Build and a third in Play without replacing the first', async ({ page }) => {
    await page.goto('/');
    await tap(page, 'Start drawing', 'Try the trout', 'More tools', 'Place drawing', 'Place');
    const before = (await worldFile(page)).world;
    await tap(page, 'Close', 'Draw another', 'Draw mine');
    expect((await worldFile(page)).world).toEqual(before);
    await tap(page, 'Close', 'Enter world', 'Draw', 'Draw mine');
    expect((await worldFile(page)).world).toEqual(before);
});

test('switch two unfinished drawings and recover the pending pose offline', async ({ page, context }) => {
    await page.goto('/');
    await tap(
        page,
        'Start drawing',
        'Try the trout',
        'More tools',
        'Place drawing',
        'Rotate',
        'Try nearby land',
        'More tools',
        'Draw another',
        'Draw mine'
    );
    await page.getByLabel('Drawing canvas').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const second = (await worldFile(page)).world;
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await tap(page, 'Resume drawing', 'Resume 1', 'Place');
    const placed = (await worldFile(page)).world;
    expect(placed.objects).toHaveLength(1);
    expect(placed.objects[0].turns).toBe(1);
    await tap(page, 'Close', 'Draw another', 'Resume drawing', 'Resume 1');
    const after = (await worldFile(page)).world;
    expect(after.objects).toEqual(placed.objects);
    expect(after.sketch).toEqual(second.sketch);
});

test('a failed paper save leaves the original in Home and permits a safe retry', async ({ page }) => {
    await page.goto('/');
    await tap(page, 'Start drawing', 'Try the trout');
    const original = (await worldFile(page)).world;
    await tap(page, 'Home');
    await failDatabaseOpen(page, 'fjordfall-paper', 'once');
    await tap(page, 'Draw new');
    await expect(page.getByRole('alert')).toContainText('Could not save your drawing');
    await tap(page, 'Continue');
    expect((await worldFile(page)).world).toEqual(original);
    await tap(page, 'Home', 'Draw new', 'Resume drawing', 'Resume 1');
    expect((await worldFile(page)).world).toEqual(original);
});

test('switch directly between two unfinished drawings on paper', async ({ page }) => {
    await page.goto('/');
    await tap(page, 'Start drawing', 'Try the trout');
    const first = (await worldFile(page)).world;
    await tap(page, 'Close', 'Home screen', 'Draw new', 'Draw mine');
    await page.getByLabel('Drawing canvas').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const second = (await worldFile(page)).world;
    expect(second.sketch).not.toEqual(first.sketch);
    await tap(page, 'Close', 'Resume drawing', 'Resume 1');
    expect((await worldFile(page)).world).toEqual(first);
    await tap(page, 'Close', 'Resume drawing', 'Resume 1');
    expect((await worldFile(page)).world).toEqual(second);
});
