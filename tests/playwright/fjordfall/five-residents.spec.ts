import { expect, test, type Page } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

async function addDrawing(page: Page, surface: 'Swim' | 'Land' | 'Air' | 'Water') {
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    if (surface === 'Swim') {
        await button(page, 'Powers').click();
        await button(page, 'Swim').click();
    }
    await button(page, 'Place preview').click();
    if (surface !== 'Swim') {
        await button(page, surface).click();
    }
    await button(page, 'Place here').click();
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    const { world } = await worldFile(page);
    await button(page, 'Close').click();
    return world;
}

async function turnAway(page: Page) {
    await button(page, 'Enter world').click();
    await expect(button(page, 'Dive')).toBeVisible();
    await page.keyboard.press('a', { delay: 350 });
    await expect(page.getByText(/Away from home/)).toBeVisible();
}

test('five consecutive creations keep their homes offline except the one explicitly moved during play', async ({ page, context }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    const first = await addDrawing(page, 'Swim');
    await turnAway(page);
    await button(page, 'Keep here').click();
    await expect(page.getByText(/Creation 1 lives here · Saved/)).toBeVisible();
    await button(page, 'Draw another').click();
    const second = await addDrawing(page, 'Swim');
    expect(second.id).toBe(first.id);
    expect(second.objects[0].id).toBe(first.objects[0].id);
    expect(second.objects[0].headingOffset).not.toBeCloseTo(first.objects[0].headingOffset ?? 0);
    await turnAway(page);
    await button(page, 'Draw').click();
    let saved = await addDrawing(page, 'Land');
    expect(saved.id).toBe(first.id);
    expect(saved.objects).toHaveLength(3);
    expect(saved.objects.slice(0, 2)).toEqual(second.objects);
    for (const surface of ['Air', 'Water'] as const) {
        await button(page, 'Draw another').click();
        const next = await addDrawing(page, surface);
        expect(next.id).toBe(first.id);
        expect(next.objects.slice(0, -1)).toEqual(saved.objects);
        saved = next;
    }
    expect(new Set(saved.objects.map((item) => item.id)).size).toBe(5);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.id).toBe(first.id);
    expect(world.objects).toEqual(saved.objects);
});

test('successive quick starts leave space between homes in the same world', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    for (const move of ['Fly', 'Drive', 'Walk', 'Crawl']) {
        if (move !== 'Fly') {
            await button(page, 'Draw').click();
        }
        for (const action of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', move + ' now']) {
            await button(page, action).click();
        }
        await expect(page.getByRole('button', { name: /^Exit Creation/ })).toBeVisible();
    }
    await button(page, 'Edit world').click();
    await expectSeparateHomes(page);
});

test('a blocked first preview offers a clear home without a manual correction', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    for (const move of ['Drive', 'Walk', 'Fly', 'Crawl']) {
        if (move !== 'Drive') {
            await button(page, 'Draw another').click();
        }
        for (const action of ['Ideas', 'Use starter', 'Make 3D', 'Powers', move, 'Place preview']) {
            await button(page, action).click();
        }
        await expect(button(page, 'Place here')).toBeEnabled();
        await button(page, 'Place here').click();
        await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    }
    await expectSeparateHomes(page);
});

async function expectSeparateHomes(page: Page) {
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(4);
    for (const [index, home] of world.objects.entries()) {
        for (const other of world.objects.slice(0, index)) {
            expect(Math.hypot(home.x - other.x, home.z - other.z)).toBeGreaterThanOrEqual(5);
        }
    }
}
