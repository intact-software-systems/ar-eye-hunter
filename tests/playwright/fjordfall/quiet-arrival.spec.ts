import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test('keeping a drawing leaves room to see it until I ask to edit', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Try the trout', 'Make 3D', 'Bring into my world', 'Place here']) {
        await button(page, name).click();
    }
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    await expect(button(page, 'Abilities')).toBeHidden({ timeout: 1000 });
    const modes = ['Draw', 'Create 3D', 'Build'];
    const navigation = page.getByRole('navigation');
    await expect(button(page, 'What if it flew?')).toBeHidden();
    for (const name of modes) {
        await expect(navigation.getByRole('button', { name, exact: true })).toBeHidden({ timeout: 1200 });
    }
    const landscape = page.getByLabel('Fjordfall landscape', { exact: true });
    for (const [width, height] of [[320, 568], [390, 780], [568, 320], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        for (
            const name of [
                'Enter world',
                'Draw another',
                'Undo placement',
                'Move again',
                'Edit tools',
                'Guide',
                'Back one stage'
            ]
        ) {
            await expect(button(page, name)).toBeInViewport({ ratio: .98, timeout: 1800 });
        }
        await expect.poll(async () =>
            landscape.evaluate((canvas) => {
                const { width, height } = canvas.getBoundingClientRect();
                return width * height / (innerWidth * innerHeight);
            })
        ).toBeGreaterThan(height < 400 ? .55 : .70);
        await page.screenshot({ path: test.info().outputPath('arrival-' + width + '.jpg'), quality: 78 });
    }
    await button(page, 'Edit tools').click();
    await expect(button(page, 'Abilities')).toBeVisible();
    for (const name of modes) {
        await expect(navigation.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await expect(button(page, 'Move again')).toBeHidden();
    await expect(button(page, 'Reposition')).toBeFocused({ timeout: 1200 });
    await button(page, 'Reposition').click();
    await button(page, 'Cancel').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
});

test('undo and redo leave a quiet move quiet until tools are opened', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Try the trout',
            'Make 3D',
            'Bring into my world',
            'Place here',
            'Move again',
            'Air',
            'Move here'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    for (const action of ['Undo', 'Redo']) {
        await button(page, action).focus();
        await page.keyboard.down('Enter');
        await expect(button(page, 'Show tools')).toBeInViewport({ ratio: .98, timeout: 1500 });
        await expect(button(page, 'Abilities')).toBeHidden();
        await expect(button(page, 'Undo')).toBeFocused({ timeout: 1300 });
        await page.keyboard.down('Enter');
        await page.keyboard.up('Enter');
        await expect(button(page, 'Undo')).toBeEnabled();
        await expect(button(page, 'Redo')).toBeEnabled({ enabled: action === 'Undo' });
        await expect(button(page, 'Move again')).toBeHidden();
        await page.screenshot({ path: test.info().outputPath(action + '.jpg'), quality: 80 });
    }
    await button(page, 'Show tools').click();
    for (const action of ['Undo', 'Redo']) {
        await button(page, action).press('Enter');
        await expect(button(page, 'Reposition')).toBeVisible();
    }
});

test('Undo placement gives keyboard focus to Show tools when the confirmation closes', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Try the trout', 'Make 3D', 'Bring into my world', 'Place here']) {
        await button(page, name).click();
    }
    await button(page, 'Undo placement').press('Enter');
    await expect(button(page, 'Show tools')).toBeFocused({ timeout: 1500 });
});

test('returning from Quick build keeps Resume legible alongside Play and the Guide', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Enter world',
            'Quick build',
            'Draw a creation',
            'Try the trout',
            'Make 3D',
            'Place in world',
            'Place here'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Move again')).toBeEnabled();
    for (const [width, height] of [[320, 568], [390, 780], [568, 320]]) {
        await page.setViewportSize({ width, height });
        for (const name of ['Enter world', 'Resume play', 'Guide', 'Back one stage']) {
            await expect(button(page, name)).toBeInViewport({ ratio: .98 });
        }
        await expect(button(page, 'Resume play').getByText('Resume', { exact: true })).toBeInViewport({
            ratio: .98,
            timeout: 1800
        });
        if (width > height) {
            const frame = (await page.getByLabel('Fjordfall landscape', { exact: true }).boundingBox())!;
            expect(frame.width * frame.height / (width * height)).toBeGreaterThan(.55);
        }
    }
    await button(page, 'Resume play').click();
    await expect(button(page, 'Quick build')).toBeVisible();
});
