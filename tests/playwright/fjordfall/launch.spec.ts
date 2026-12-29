import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    worldFile
} from './studio-controls.ts';

for (
    const [kind, action, ability] of [
        ['Bird', 'Take flight', 'Fly'],
        ['Vehicle', 'Start driving', 'Drive'],
        ['Boat', 'Set sail', 'Float'],
        ['Companion', 'Keep here · Meet companion', 'Follow'],
        ['Building', 'Visit building', undefined]
    ] as const
) {
    test('launch as ' + kind + ' from a drawing', async ({ page }) => {
        await page.goto('/#studio');
        for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Launch as…', kind]) {
            await button(page, name).click();
        }
        const destination = kind === 'Boat' ? 'Archipelago' : 'Fjordfall · 0 objects';
        if (kind === 'Vehicle' || kind === 'Companion') {
            await expect(page.getByText(kind === 'Vehicle' ? /Drive a copy/ : /Meet a copy/).filter({ visible: true }))
                .toBeInViewport({ timeout: 1800 });
            await picture(page, 'copy-' + kind);
        }
        await button(page, destination).click();
        await expect(page.getByLabel(kind + ' placement preview')).toBeVisible();
        await button(page, 'Turn creation').click();
        await button(page, 'Undo placement').click();
        if (kind === 'Boat') {
            await button(page, 'Back').click();
            await button(page, destination).click();
            await page.evaluate(() =>
                new Promise<void>((resolve) => {
                    let remaining = 14;
                    function draw() {
                        if (--remaining > 0) {
                            requestAnimationFrame(draw);
                        }
                        else {
                            resolve();
                        }
                    }
                    requestAnimationFrame(draw);
                })
            );
            await picture(page, 'launch-boat');
        }
        await button(page, action).click();
        await expect(button(page, 'Edit world')).toBeVisible();
        if (ability && ability !== 'Follow') {
            await expect(button(page, 'Exit Creation 1')).toBeVisible();
        }
        if (kind === 'Bird') {
            await expect(button(page, 'Honk')).toHaveCount(0);
            await expect(button(page, 'Lights')).toHaveCount(0);
            if (test.info().project.name === 'desktop') {
                await expect(page.getByText('W/S fly · A/D steer · R ascend · Q descend')).toBeVisible({
                    timeout: 1500
                });
            }
            else {
                await expect(button(page, 'Forward')).toBeVisible();
            }
            await picture(page, 'launch-flight');
        }
        await button(page, 'Edit world').click();
        const { world } = await worldFile(page);
        expect(world.objects).toHaveLength(1);
        if (ability) {
            expect(world.objects[0].abilities?.enabled).toContain(ability);
        }
        expect(world.objects[0].turns).toBe(0);
        if (kind === 'Boat') {
            expect(world.terrain?.landscape).toBe('Archipelago');
        }
        else {
            expect(world.sketch.grid.some(Boolean)).toBe(true);
        }
    });
}

test('launch chooser rejects dry ground for boats, cancels cleanly and places once in Build', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Launch as…']) {
        await button(page, name).click();
    }
    await picture(page, 'launch-types');
    await button(page, 'Boat').click();
    await button(page, 'Blank world').click();
    await expect(page.getByRole('alert')).toContainText(/water/i);
    await expect(button(page, 'Set sail')).toHaveCount(0);
    await button(page, 'Back').click();
    await button(page, 'Fjordfall · 0 objects').click();
    await expect(page.getByLabel('Boat placement preview')).toBeVisible();
    await expect(button(page, 'Set sail')).toBeEnabled();
    await button(page, 'Back').click();
    await expect(button(page, 'Fjordfall · 0 objects')).toBeFocused();
    await button(page, 'Back').click();
    await expect(button(page, 'Boat')).toBeFocused();
    await button(page, 'Back').click();
    await expect(button(page, 'Launch as…')).toBeFocused();
    await button(page, 'Fly').click();
    await button(page, 'Other worlds').click();
    await expect(button(page, 'Fjordfall · 0 objects')).toHaveCount(0);
    await button(page, 'Back').click();
    await expect(button(page, 'Other worlds')).toBeFocused();
    await button(page, 'Back').click();
    await expect(button(page, 'Fly')).toBeFocused();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Bring to life')).toBeFocused();
    for (const name of ['Bring to life', 'Launch as…', 'Building', 'Fjordfall · 0 objects']) {
        await button(page, name).click();
    }
    await button(page, 'Move left').click();
    await expect(button(page, 'Undo placement')).toBeEnabled();
    await page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Objects · 1', exact: true })).toBeVisible();
    await button(page, 'Undo').click();
    await expect(page.getByRole('heading', { name: 'Objects · 0', exact: true })).toBeVisible();
    await button(page, 'Create').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
});

test('continue the same drawing after cancelling a flight', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const original = (await worldFile(page)).world;
    await button(page, 'Close').click();

    for (const name of ['Bring to life', 'Fly', 'Other worlds', 'Sky Islands', 'Cancel']) {
        await button(page, name).click();
    }
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await page.reload();
    await button(page, 'Continue').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
    expect((await worldFile(page)).world).toEqual(original);
});

test('steer a trout over Sky Islands and reopen its original draft from Home', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    const name = page.getByLabel('Object name');
    await name.fill('Luna');
    await name.press('Enter');
    await expect(page.getByText('Draft saved', { exact: true })).toBeVisible();
    const original = (await worldFile(page)).world;
    await button(page, 'Close').click();

    for (const action of ['Bring to life', 'Fly', 'Other worlds', 'Sky Islands', 'Take flight']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Exit Luna')).toBeVisible();
    await button(page, 'Map').click();
    await page.getByLabel('World map').press('Shift+ArrowUp');
    await button(page, 'Guide me').click();
    const directions = page.getByLabel('Waypoint directions');
    await expect(directions).toContainText('Ahead');
    await page.keyboard.down('w');
    await page.keyboard.down('d');
    await expect(directions).toContainText('Left');
    await page.keyboard.up('d');
    await page.keyboard.up('w');

    await button(page, 'Edit world').click();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await page.reload();
    await button(page, 'Open Fjordfall').click();
    await expect(name).toHaveValue('Luna');
    expect((await worldFile(page)).world).toEqual(original);
});

test('Companion keeps the chosen home in reach and restores each step in short landscape', async ({ page, hasTouch }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Make a friend']) {
        await button(page, name).click();
    }

    const workshop = page.getByLabel('Creation workshop', { exact: true });
    const backgroundTaps = await workshop.evaluateHandle((canvas) => {
        const taps: string[] = [];
        canvas.addEventListener('pointerdown', (event) => taps.push(event.type));
        canvas.addEventListener('click', (event) => taps.push(event.type));
        return taps;
    });
    const home = button(page, 'Fjordfall · 0 objects');
    const back = button(page, 'Back');
    await expect(back).toBeFocused();
    await button(page, 'Change world').click();
    await home.click({ trial: true, timeout: 3000 });
    await page.getByLabel('Companion name').fill('Finn');
    await button(page, 'My worlds').click();
    if (hasTouch) {
        await home.scrollIntoViewIfNeeded();
    }
    else {
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await expect(home).toBeFocused();
    }
    const homeTop = await home.evaluate((node) => node.getBoundingClientRect().top);
    if (hasTouch) {
        await home.tap();
    }
    else {
        await page.keyboard.press('Enter');
    }
    await expect(back).toBeFocused();
    await button(page, 'Turn creation').click();
    await button(page, 'Undo placement').click();
    const hint = page.getByText(/This spot is home/);
    await hint.scrollIntoViewIfNeeded();
    await expect(hint).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Meet companion')).toBeInViewport({ ratio: 1 });
    await back.click();
    await expect(home).toBeFocused();
    await expect(button(page, 'My worlds')).toHaveAttribute('aria-pressed', 'true');
    expect(await home.evaluate((node) => node.getBoundingClientRect().top)).toBeCloseTo(homeTop, 0);
    await expect(page.getByLabel('Companion name')).toHaveValue('Finn');
    await back.click();
    await expect(button(page, 'Here · Fjordfall')).toBeVisible();
    await back.click();
    await expect(button(page, 'Make a friend')).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(button(page, 'Bring to life')).toBeFocused();
    expect(await backgroundTaps.jsonValue()).toEqual([]);
    expect((await worldFile(page)).world.objects).toEqual([]);
});
