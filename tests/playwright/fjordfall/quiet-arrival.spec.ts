import { expect, test } from '@playwright/test';

import { drawRecipe } from './drawings/draw-recipe.ts';
import { button, worldFile } from './studio-controls.ts';

test('keeping a drawing leaves room to see it until I ask to edit', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Choose spot', 'Place here']) {
        await button(page, name).click();
    }
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    await expect(button(page, 'Abilities')).toBeHidden({ timeout: 1000 });
    const modes = ['Draw', 'Create 3D', 'Build'];
    const navigation = page.getByRole('navigation');
    await expect(button(page, 'Preview a flying copy')).toBeHidden();
    for (const name of modes) {
        await expect(navigation.getByRole('button', { name, exact: true })).toBeHidden({ timeout: 1200 });
    }
    const landscape = page.getByLabel('Fjordfall landscape', { exact: true });
    for (const [width, height] of [[320, 568], [390, 780], [480, 320], [568, 320], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        for (
            const name of [
                'Enter world',
                'Draw another',
                'Undo placement',
                'Move again',
                'Build tools',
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
    await button(page, 'Build tools').click();
    await expect(button(page, 'Abilities')).toBeVisible();
    for (const name of modes) {
        await expect(navigation.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await expect(button(page, 'Move again')).toBeHidden();
    await expect(button(page, 'Reposition')).toBeFocused({ timeout: 1200 });
    for (const [width, height] of [[320, 568], [480, 320], [844, 390], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        const visit = button(page, 'Visit nearby');
        await expect(visit).toBeInViewport({ ratio: .98 });
        expect(
            await visit.evaluate((node) =>
                node.scrollHeight <= node.clientHeight && node.scrollWidth <= node.clientWidth
            ),
            'Header at ' + width
        ).toBe(true);
        await page.screenshot({ path: test.info().outputPath('inspected-' + width + '.jpg') });
    }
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
            'Ideas',
            'Use starter',
            'Make 3D',
            'Choose spot',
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
        const feedback = page.getByText('Move undone · Back in Build', { exact: true });
        await expect(feedback).toBeVisible({ visible: action === 'Undo' });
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
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Choose spot', 'Place here']) {
        await button(page, name).click();
    }
    await button(page, 'Undo placement').press('Enter');
    await expect(button(page, 'Show tools')).toBeFocused({ timeout: 1500 });
    const notice = page.getByRole('status').filter({ hasText: 'Placement undone · Back in Build' });
    await expect(notice).toBeInViewport({ ratio: .98 });
    await expect(button(page, 'Redo')).toBeEnabled();
});

test('undo in a game skips the feedback for leaving a placement confirmation', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Build', 'Games', 'Create game']) {
        await button(page, name).click();
    }
    await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Place in world', 'Place here']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Reposition')).toBeVisible();
    await expect(button(page, 'Undo placement')).toBeHidden();
    await button(page, 'Undo').click();
    await expect(button(page, 'Redo')).toBeEnabled();
    await expect(page.getByText(/undone · Back in Build/)).toHaveCount(0, { timeout: 1000 });
});

test('returning from Quick build keeps Resume legible alongside Play and the Guide', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Enter world',
            'Quick build',
            'Draw a creation',
            'Ideas',
            'Use starter',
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
    await expect(button(page, 'Free flight').getByText(/camera/i)).toBeInViewport({ ratio: .98, timeout: 1200 });
});

test('a drawing made from Play can learn to fly directly after placement', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Enter world', 'Quick build', 'Draw a creation', 'Draw mine']) {
        await button(page, name).click();
    }
    await drawRecipe(page, 'bird', [[2, 'Brush', [18, 27, 31, 37, 43, 24, 48, 28]]]);
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    const powers = button(page, 'Powers');
    for (const stage of ['placement', 'arrival']) {
        await expect(powers).toHaveAccessibleDescription('Stay', { timeout: 2000 });
        for (const [width, height] of [[320, 568], [390, 780], [568, 320], [820, 1180]]) {
            await page.setViewportSize({ width, height });
            await expect(powers).toBeInViewport({ ratio: .98 });
            await expect(powers.getByText('Stay', { exact: true })).toBeInViewport({ ratio: .98, timeout: 1200 });
            expect(
                await powers.evaluate((node) =>
                    node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight
                )
            ).toBe(true);
            const box = (await powers.boundingBox())!;
            expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
            await page.screenshot({ path: test.info().outputPath(stage + '-bird-' + width + '.jpg') });
        }
        if (stage === 'placement') {
            await button(page, 'Place here').click();
        }
    }
    await expect(button(page, 'Resume play')).toHaveAccessibleName('Resume exploring', { timeout: 1000 });
    await expect(button(page, 'Enter world')).toHaveAccessibleName('Visit nearby', { timeout: 1000 });
    await expect(button(page, 'Resume play')).not.toHaveClass(/primary/);
    await expect(button(page, 'Visit nearby')).toHaveText('Visit nearby');
    await expect(button(page, 'Visit nearby')).toHaveClass(/primary/);
    await expect(powers).not.toHaveClass(/primary/);
    await powers.press('Enter');
    await button(page, 'Fly').click();
    await expect(button(page, 'Fly')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Apply changes').click();
    await expect(powers).toHaveAccessibleDescription('Fly');
    await expect(button(page, 'Steer it')).toHaveClass(/primary/);
    await expect(powers).not.toHaveClass(/primary/);
    await expect(powers.getByText('Fly', { exact: true })).toBeVisible();
    await button(page, 'Steer it').click();
    await expect(button(page, 'Ascend')).toBeVisible({ timeout: 2500 });
    await expect(button(page, 'Exit Creation 1')).toBeVisible({ timeout: 2500 });
});

test('visiting a stationary trout leaves the explorer in control and the same resident offline', async ({ page, context }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Place in world', 'Place here']) {
        await button(page, name).click();
    }
    const before = (await worldFile(page)).world;
    await button(page, 'Close').click();
    await page.screenshot({ path: test.info().outputPath('visit.jpg') });
    await expect(button(page, 'Visit nearby')).toBeInViewport({ ratio: .98, timeout: 2000 });
    await button(page, 'Visit nearby').click();
    await button(page, 'Actions for Creation 1').click();
    const menu = page.getByRole('dialog', { name: 'Creation 1 actions' });
    await expect(menu).toContainText('You’re nearby');
    await expect(menu.getByRole('button', { name: /^(Play|Visit nearby|Steer it|Swim as it)$/ })).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('nearby.jpg') });
    const nearby = button(page, 'Actions for Creation 1');
    // On a slow device the next key press comes before the browser reports the menu closed.
    await menu.getByRole('button', { name: 'Close' }).evaluate((close: HTMLButtonElement) => {
        close.click();
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', key: 's' }));
    });
    await expect(nearby).toBeHidden();
    await page.keyboard.up('s');
    await button(page, 'Edit world').click();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const after = (await worldFile(page)).world;
    expect(after.id).toBe(before.id);
    expect(after.objects).toEqual(before.objects);
});

test('place a follower directly and arrive beside it without opening any dialogs', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Powers', 'Follow', 'Hide tools']) {
        await button(page, name).click();
    }
    for (const name of ['Choose spot', 'Place here', 'Visit nearby']) {
        const action = button(page, name);
        await expect(action).toBeEnabled();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        if (name === 'Visit nearby') {
            await expect(button(page, 'Powers')).toContainText('Follow', { timeout: 1500 });
            await expect(button(page, 'Powers')).not.toHaveClass(/primary/);
        }
        await expect(action).toHaveClass(/primary/);
        await action.click();
    }
    await expect(button(page, 'Actions for Creation 1')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world.objects).toMatchObject([{ behavior: { kind: 'Follow' } }]);
});
