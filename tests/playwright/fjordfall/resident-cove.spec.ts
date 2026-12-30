import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { readFile } from 'node:fs/promises';

import {
    button,
    place,
    placementPrecision,
    worldFile
} from './studio-controls.ts';

async function readLibraryBackup(page: Page) {
    const backup = button(page, 'Back up library');
    if (!await backup.isVisible()) {
        await page.getByText('My library', { exact: true }).click();
    }
    const download = page.waitForEvent('download');
    await backup.click();
    return readFile(await (await download).path(), 'utf8');
}

test('teach a resident to swim in its own cove and reopen the same fish offline', async ({ page, context }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    const { world: before } = await worldFile(page);
    const [resident] = before.objects;
    expect(resident.swim).toBeUndefined();
    const library = await readLibraryBackup(page);
    expect(JSON.parse(library).versions).toMatchObject([{ id: resident.libraryVersion, kind: 'Draft' }]);
    await button(page, 'Close').click();
    await button(page, 'Edit creation').click();
    await button(page, 'Powers').click();
    await expect(button(page, 'Swim')).toBeVisible();
    await button(page, 'Swim').click();
    await button(page, 'Choose water').click();
    await expect(button(page, 'Water')).toHaveAttribute('aria-pressed', 'true');
    await placementPrecision(page);
    const x = Number(await page.getByRole('spinbutton', { name: 'X', exact: true }).inputValue());
    const z = Number(await page.getByRole('spinbutton', { name: 'Z', exact: true }).inputValue());
    expect([x, z]).not.toEqual([resident.x, resident.z]);
    await button(page, 'Move here').click();
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.id).toBe(before.id);
    expect(world.objects).toMatchObject([{
        id: resident.id,
        libraryVersion: resident.libraryVersion,
        sketch: resident.sketch,
        x,
        z,
        swim: { mode: 'Free swim' }
    }]);
    expect(await readLibraryBackup(page)).toBe(library);
});

for (const order of ['power first', 'water first']) {
    test('a plain drawing can swim here with ' + order, async ({ page }) => {
        await page.goto('/');
        await button(page, 'Start drawing').click();
        const paper = page.getByLabel('Drawing canvas');
        const box = (await paper.boundingBox())!;
        await page.mouse.move(box.x + box.width * .35, box.y + box.height * .48);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * .65, box.y + box.height * .56, { steps: 16 });
        await page.mouse.up();
        await button(page, 'Make 3D').click();
        if (order === 'power first') {
            await button(page, 'Powers').click();
            await button(page, 'Swim').click();
        }
        await button(page, 'Place in world').click();
        if (order === 'water first') {
            await button(page, 'Water').click();
            await expect(page.getByText('Make it swim?')).toBeVisible({ timeout: 2000 });
            await button(page, 'Swim').click();
        }
        await expect(button(page, 'Water')).toHaveAttribute('aria-pressed', 'true', { timeout: 2200 });
        await button(page, 'Rotate').click();
        await button(page, 'Powers').click();
        await expect(button(page, 'Swim')).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Swim').click();
        const settings = page.getByRole('dialog', { name: 'Edit swimming' });
        await expect(settings).toBeVisible({ timeout: 1500 });
        await settings.getByRole('button', { name: 'Done', exact: true }).click();
        await button(page, 'Back').click();
        await button(page, 'Place here').click();
        await expect(button(page, 'Saved')).toBeVisible();
        const { world } = await worldFile(page);
        expect(world.name).toBe('Fjordfall');
        expect(world.objects).toMatchObject([{ swim: { mode: 'Free swim' }, turns: 1 }]);
    });
}

test('Free leaves the point alone and Undo restores a previous preview without adding a resident', async ({ page }) => {
    await page.goto('/#studio');
    for (const action of ['Ideas', 'Use starter', 'Make 3D', 'Place in world']) {
        await button(page, action).click();
    }
    for (const name of ['Free', 'Powers', 'Undo adjustment', 'Rotate']) {
        await expect(button(page, name)).toBeInViewport({ ratio: .98, timeout: 2200 });
    }
    await button(page, 'Water').click();
    await button(page, 'Keep as is').click();
    await button(page, 'Free').click();
    await button(page, 'Rotate').click();
    await button(page, 'Undo adjustment').click();
    await button(page, 'Place here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ turns: 0, z: expect.any(Number) }]);
    expect(world.objects[0].z).toBeLessThan(-6);
    expect(world.objects[0].swim).toBeUndefined();
});

test('arrival keeps creation actions together and Play controls the swimmer beside its twin', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    const arrival = page.getByRole('complementary', { name: 'Placed creation' });
    for (const number of [1, 2]) {
        for (const action of ['Ideas', 'Use starter', 'Make 3D', 'Powers', 'Swim', 'Place in world', 'Place here']) {
            await button(page, action).click();
        }
        await expect(arrival).toContainText('Creation ' + number + ' lives here', { timeout: 2000 });
        for (const name of ['Swim as it', 'Edit creation', 'Move again', 'Draw another']) {
            await expect(arrival.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: .98 });
        }
        if (number === 1) {
            await button(page, 'Draw another').click();
        }
    }
    await button(page, 'Enter world').click();
    await expect(button(page, 'Dive')).toBeVisible();
    await expect(page.getByRole('status', { name: 'Creation 2' })).toBeVisible();
});

test('placement retains the chosen water, rotation and new power through offline Home and reload', async ({ page, context }) => {
    await page.goto('/');
    for (
        const action of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Place in world',
            'Water',
            'Swim',
            'Rotate'
        ]
    ) {
        await button(page, action).click();
    }
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await button(page, 'Home screen').click();
    await page.reload();
    await button(page, 'Continue').click();
    await expect(button(page, 'Water')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Powers').click();
    await expect(button(page, 'Swim')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Back').click();
    await button(page, 'Place here').click();
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ turns: 1, swim: { mode: 'Free swim' } }]);
});
