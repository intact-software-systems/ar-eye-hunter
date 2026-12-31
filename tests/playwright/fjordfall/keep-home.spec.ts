import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import { holdWorldSave } from './hold-world-save.ts';
import { button, picture, worldFile } from './studio-controls.ts';

async function turnFish(page: Page) {
    // Away from home can appear on the first steering sample, before a visible turn.
    await page.keyboard.press('a', { delay: 350 });
    await expect(page.getByText(/Away from home/)).toBeVisible({ timeout: 1800 });
}

for (
    const [scenario, database] of [
        ['pending world save', ''],
        ['failed world save', 'fjordfall'],
        ['failed workspace save', 'fjordfall-workspaces']
    ]
) {
    test('Play toolbar Draw waits for Keep here · ' + scenario, async ({ page }) => {
        await page.goto('/');
        for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim now']) {
            await button(page, name).click();
        }
        await expect(button(page, 'Dive')).toBeVisible();
        await turnFish(page);
        const draw = button(page, 'Draw');
        await expect(draw).toBeEnabled();
        if (database) {
            await failDatabaseOpen(page, database, 'once');
        }
        else {
            await page.evaluate(holdWorldSave, false);
        }
        await button(page, 'Keep here').click();
        if (!database) {
            await expect(page.getByText(/Saving… · Fjordfall/)).toBeVisible();
            await expect(draw).toBeDisabled();
            await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
        }
        else {
            const retry = button(page, 'Retry save');
            await expect(retry).toBeEnabled();
            await expect(draw).toBeDisabled();
            await retry.click();
        }
        await expect(page.getByText(/lives here · Saved/)).toBeVisible();
        await expect(draw).toBeEnabled();
        await draw.click();
        await button(page, 'Draw mine').click();
        const { world } = await worldFile(page);
        expect(world.objects).toHaveLength(1);
        expect(world.objects[0].headingOffset).not.toBeCloseTo(0);
        await button(page, 'Close').click();
        await button(page, 'Explore world').click();
        await button(page, 'Become fish').click();
        await expect(button(page, 'Dive')).toBeVisible();
    });
}

async function checkHomeEdge(page: Page, activity: string, saved: boolean) {
    const original = page.viewportSize()!;
    const choices = saved ? ['Keep playing', 'Draw another', 'Undo'] : ['Keep here', 'Return home'];
    for (const [width, height] of [[390, 780], [320, 568], [320, 480], [480, 320], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await picture(page, activity + '-' + (saved ? 'saved-' : 'away-') + width + '-' + height);
        for (const label of choices) {
            const control = button(page, label);
            await expect(control).toBeInViewport({ ratio: .99 });
            const frame = (await control.boundingBox())!;
            expect(Math.min(frame.width, frame.height)).toBeGreaterThanOrEqual(44);
            const edge = width > height ? height - frame.y - frame.height : frame.y;
            expect.soft(edge, label + ' at ' + width).toBeLessThanOrEqual(width > height ? 24 : 92);
            await control.click({ trial: true, timeout: 1200 });
        }
    }
    await page.setViewportSize(original);
}

test('steer a swimmer, change its home and reopen offline with one resident', async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (
        const label of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish',
            'Become fish'
        ]
    ) {
        await button(page, label).click();
    }
    await turnFish(page);
    await checkHomeEdge(page, 'fish', false);
    await button(page, 'Keep here').click({ timeout: 3000 });
    await expect(button(page, 'Draw another')).toBeInViewport({ ratio: .98 });
    await checkHomeEdge(page, 'fish', true);
    await picture(page, 'kept');
    await button(page, 'Keep playing').click();
    await page.keyboard.down('w');
    await page.waitForTimeout(480);
    await page.keyboard.up('w');
    await button(page, 'Follow fish').click();
    await button(page, 'Become fish').click();
    await button(page, 'Return home').click();
    await expect(page.getByText('Lives here · Archipelago')).toBeVisible();
    await expect(button(page, 'Keep here')).toBeHidden();
    await button(page, 'Return to shore').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].headingOffset).not.toBeCloseTo(0);
    expect(world.objects[0].swim?.homeDepth).toBeGreaterThan(0);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    expect((await worldFile(page)).world.objects).toEqual(world.objects);
});

test('change a flight home twice, undo the second and keep the first altitude', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    for (
        const label of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Fly',
            'Copy here',
            'Keep here · Take flight'
        ]
    ) {
        await button(page, label).click();
    }
    async function climb(first: boolean) {
        await expect(button(page, 'Ascend')).toBeVisible();
        await page.keyboard.down('r');
        await expect(page.getByText(/Away from home/)).toBeVisible({ timeout: 3500 });
        await page.keyboard.up('r');
        await expect(page.getByText(/Away from home/)).toBeVisible({ timeout: 2500 });
        if (first) {
            await checkHomeEdge(page, 'flight', false);
        }
        await button(page, 'Keep here').click();
        await expect(button(page, 'Draw another')).toBeVisible();
    }
    await climb(true);
    await checkHomeEdge(page, 'flight', true);
    await picture(page, 'flight');
    await climb(false);
    await button(page, 'Undo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const [first] = (await worldFile(page)).world.objects;
    expect(first.height).toBeGreaterThan(0);
    await button(page, 'Close').click();
    await button(page, 'Redo').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    const [second] = world.objects;
    expect(second.id).toBe(first.id);
    expect(second.height).toBeGreaterThan(first.height!);
});
