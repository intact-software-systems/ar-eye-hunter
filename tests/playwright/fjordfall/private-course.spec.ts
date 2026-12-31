import { expect, test } from '@playwright/test';

import { hasDrawingAndWater } from './rendering-checks.ts';
import { button, worldFile } from './studio-controls.ts';

for (const power of ['Stay', 'Walk', 'Crawl', 'Swim', 'Fly', 'Drive', 'Float']) {
    test('Test as is previews ' + power + ' and returns to the same private drawing', async ({ page }) => {
        await page.goto('/');
        await button(page, 'Choose world').click();
        await button(page, 'Blank world').click();
        for (const action of ['Ideas', 'Use starter', 'Make 3D', 'Powers']) {
            await button(page, action).click();
        }
        const name = page.getByLabel('Object name', { exact: true });
        await name.fill('Ripple');
        await name.blur();
        const choice = button(page, power);
        await choice.click();
        await expect(choice).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Test as is').click();
        await expect(button(page, 'Restart')).toBeVisible();
        await expect(button(page, 'Choose spot')).toBeInViewport({ ratio: 1 });
        if (power === 'Swim') {
            await expect(button(page, 'Dive')).toBeVisible();
            await expect(button(page, 'Rise')).toBeVisible();
            await expect.poll(async () =>
                page.evaluate(hasDrawingAndWater, {
                    bytes: (await page.screenshot()).toString('base64'),
                    drawing: 'trout' as const
                })
            ).toBe(true);
        }
        else if (power === 'Stay') {
            await expect(button(page, 'Camera')).toBeVisible();
            await expect(button(page, 'Exit Ripple')).toBeHidden();
        }
        else {
            await expect(button(page, 'Exit Ripple')).toBeVisible();
            if (power === 'Walk' || power === 'Crawl') {
                const show = button(page, 'Show controls');
                if (await show.isVisible()) {
                    await show.click();
                }
                await expect(page.getByRole('note', { name: 'Movement controls' })).toContainText(power.toLowerCase());
            }
            else if (power === 'Fly') {
                await expect(button(page, 'Ascend')).toBeVisible();
            }
            else {
                await page.keyboard.down('w');
                await expect(page.getByText(/^[1-9]\d* km\/h$/)).toBeVisible();
                await page.keyboard.up('w');
            }
        }
        await button(page, 'Back').click();
        await expect(name).toHaveValue('Ripple');
        await expect(choice).toHaveAttribute('aria-pressed', 'true');
        const { world } = await worldFile(page);
        expect(world.terrain?.landscape).toBe('Blank world');
        expect(world.objects).toEqual([]);
    });
}

test('place two trial drawings into one world only after confirmation', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    for (const name of ['Coral', 'Minnow']) {
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
        await button(page, 'Make 3D').click();
        const field = page.getByLabel('Object name', { exact: true });
        await field.fill(name);
        await field.press('Enter');
        if (name === 'Minnow') {
            await button(page, 'Powers').click();
            await button(page, 'Swim').click();
        }
        await button(page, 'Test as is').click();
        await expect(button(page, 'Restart')).toBeVisible();
        const place = button(page, 'Choose spot');
        await expect(place).toBeVisible({ timeout: 2000 });
        for (const [width, height] of [[320, 568], [390, 844], [480, 320], [540, 320], [568, 320], [844, 390]]) {
            await page.setViewportSize({ width, height });
            const cue = page.getByRole('strong').filter({ hasText: 'Test only' });
            if (name === 'Coral') {
                await expect(page.getByText(/Back → Play in world → Customise/)).toBeInViewport({ ratio: 1 });
            }
            await expect(cue).toBeInViewport({ ratio: 1 });
            const label = await cue.evaluate((node) => node.getBoundingClientRect().toJSON());
            for (const action of ['Home screen', 'Back', 'Restart', 'Choose spot', 'Mute']) {
                const control = button(page, action);
                await expect(control).toBeInViewport({ ratio: 1 });
                expect(
                    await control.evaluate((node, cue) => {
                        const { x, y, width, height } = node.getBoundingClientRect();
                        return width >= 44 && height >= 44 &&
                            (x + width <= cue.left || x >= cue.right || y + height <= cue.top || y >= cue.bottom) &&
                            node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
                    }, label),
                    action
                ).toBe(true);
            }
            await page.screenshot({ path: test.info().outputPath(name + '-' + width + '.jpg') });
        }
        await page.keyboard.down('w');
        await place.press('Enter');
        await page.keyboard.up('w');
        await expect(button(page, 'Place here')).toBeVisible();
        if (name === 'Coral') {
            await button(page, 'Cancel').click();
            await expect(field).toHaveValue(name);
            expect((await worldFile(page)).world.objects).toHaveLength(0);
            for (const action of ['Close', 'Test as is', 'Choose spot']) {
                await button(page, action).click();
            }
        }
        await button(page, 'Place here').click();
        await expect(page.getByText(name + ' lives here · Saved ✓')).toBeVisible();
        if (name === 'Coral') {
            await button(page, 'Draw another').click();
        }
    }
    const { world } = await worldFile(page);
    expect(world.objects.map((item) => item.name)).toEqual(['Coral', 'Minnow']);
    expect(world.objects[1].swim).toBeDefined();
});

test('testing an edit or a library copy does not offer another placement', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const action of ['Ideas', 'Use starter', 'Make 3D', 'Choose spot', 'Place here', 'Edit creation', 'Test as is']
    ) {
        await button(page, action).click();
    }
    await expect(button(page, 'Restart')).toBeVisible();
    await expect(page.getByText('Test only', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Place\b/ })).toHaveCount(0);
    for (const action of ['Back', 'Discard edits', 'Home screen', 'My library', 'Try a copy']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Restart')).toBeVisible();
    await expect(page.getByText('Test only', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Place\b/ })).toHaveCount(0);
    await button(page, 'Back').click();
    await expect(button(page, 'Try a copy')).toBeFocused();
});
