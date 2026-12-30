import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

async function advanced(page: Page, preset: string) {
    await button(page, 'Workspace layout').click();
    await button(page, 'Advanced').click();
    await page.getByLabel('Workspace preset').selectOption(preset);
}
async function apply(page: Page) {
    await button(page, 'Apply layout').click();
    await expect(page.getByText('Layout saved on this device.')).toBeVisible();
    await button(page, 'Close').click();
}
test('pin and restore personal shortcuts without changing a drawing or resetting its history', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    const pins = page.getByRole('group', { name: 'Pinned tools' });
    await expect(pins).toHaveCount(0);
    await openEditorSettings(page);
    await advanced(page, 'Creator');
    await page.getByLabel('Draw shortcut 1').selectOption('Live 3D');
    await page.getByLabel('Draw shortcut 2').selectOption('Brush');
    await picture(page, 'layout-settings');
    await apply(page);
    await button(page, 'Shortcut 1 Live 3D').click();
    await expect(button(page, 'Hide preview')).toBeVisible();
    await page.keyboard.press('2');
    await expect(button(page, 'Brush')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'pinned-draw');
    await openEditorSettings(page);
    await advanced(page, 'Animator');
    await button(page, 'Cancel layout').click();
    await button(page, 'Close').click();
    await expect(button(page, 'Shortcut 1 Live 3D')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Undo').click();
    await expect(button(page, 'Draw mine')).toBeVisible();
    await expect(button(page, 'Shortcut 1 Live 3D')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Hide preview')).toBeVisible();
    await button(page, 'Redo').click();
    await button(page, 'More tools').click();
    await expect(button(page, 'Clear')).toBeVisible();
    await expect(button(page, 'Draw mine')).toHaveCount(0);
    await expect(page.getByLabel('Rotate drawing in 3D')).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await expect(button(page, 'Shortcut 1 Live 3D')).toBeVisible();
    await openEditorSettings(page);
    await button(page, 'Workspace layout').click();
    await button(page, 'Reset layout').click();
    await apply(page);
    await expect(pins).toHaveCount(0);
    const { world } = await worldFile(page);
    expect(world.sketch.grid.some(Boolean)).toBe(true);
});
test('sculpt and animate with pins, ignoring keys inside fields and dialogs', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    await advanced(page, 'Sculptor');
    await apply(page);
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shortcut 1 Raise').click();
    await expect(button(page, 'Pull')).toHaveAttribute('aria-pressed', 'true');
    await page.getByLabel('Object name').fill('Fish');
    await page.keyboard.press('2');
    await expect(page.getByLabel('Object name')).toHaveValue('Fish2');
    await expect(button(page, 'Pull')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Enter');
    await page.keyboard.press('2');
    await expect(page.getByLabel('Stroke shape')).toHaveValue('Carve');
    await picture(page, 'pinned-sculpt');
    await button(page, 'Worlds').click();
    await page.keyboard.press('1');
    await button(page, 'Settings').click();
    await advanced(page, 'Animator');
    await apply(page);
    await expect(page.getByLabel('Stroke shape')).toHaveValue('Carve');
    await button(page, 'Shortcut 1 Animate').click();
    await expect(page.getByLabel('Animate target')).toBeVisible();
    await button(page, 'Shape').click();
    await expect(page.getByLabel('Object name')).toHaveValue('Fish2');
});
test('use the build preset and suspend shortcuts during placement', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    await advanced(page, 'Game designer');
    await apply(page);
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await expect(page.getByRole('group', { name: 'Pinned tools' })).toHaveCount(0);
    await page.keyboard.press('1');
    await expect(button(page, 'Place')).toBeVisible();
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    await button(page, 'Shortcut 1 Games').click();
    await expect(button(page, 'Create game')).toBeVisible();
    await expect(button(page, 'Creation 1')).toHaveCount(0);
    await button(page, 'Shortcut 3 Next object').click();
    await expect(button(page, 'Deselect')).toBeVisible();
    await expect(button(page, 'Creation 1')).toHaveCount(0);
    await button(page, 'Deselect').click();
    await expect(button(page, 'Games')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Done').click();
    await button(page, 'Shortcut 2 Terrain').click();
    await expect(page.getByLabel('Landscape type')).toBeVisible();
    await expect(button(page, 'Creation 1')).toHaveCount(0);
    await picture(page, 'pinned-build');
    await button(page, 'Shortcut 2 Terrain').click();
    await expect(button(page, 'Creation 1')).toBeVisible();
});

test('keep the shortcut picker touch sized and confirmation reachable on a small phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await openEditorSettings(page);
    await advanced(page, 'World builder');
    for (const picker of await page.getByLabel(/shortcut [123]$/).all()) {
        expect((await picker.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await expect(button(page, 'Apply layout')).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 568, height: 320 });
    await page.getByLabel('Build shortcut 3').selectOption('Games');
    await expect(button(page, 'Apply layout')).toBeInViewport({ ratio: 1 });
    await apply(page);
});

test('a number key during drawing cannot cancel the active stroke', async ({ page }) => {
    await page.goto('/#studio');
    await openEditorSettings(page);
    await advanced(page, 'World builder');
    await apply(page);
    await button(page, 'Draw mine').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.keyboard.press('3');
    await page.mouse.move(box.x + box.width / 2 + 36, box.y + box.height / 2, { steps: 3 });
    await page.mouse.up();
    await expect(button(page, 'Pencil')).toHaveAttribute('aria-pressed', 'true', { timeout: 1500 });
    await expect(button(page, 'Undo')).toBeEnabled();
    await page.keyboard.press('3');
    await expect(button(page, 'Fill')).toHaveAttribute('aria-pressed', 'true');
});
test('simple keeps custom pins for later even if the device cannot save', async ({ page }) => {
    await page.addInitScript(() => {
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (name, version) {
            if (name.includes('fjordfall-controls')) {
                throw Error('Unavailable');
            }
            return open.call(this, name, version);
        };
    });
    await page.goto('/#studio');
    await openEditorSettings(page);
    await advanced(page, 'Explorer');
    await page.getByLabel('Draw shortcut 1').selectOption('Ellipse');
    await button(page, 'Apply layout').click();
    await expect(page.getByText('Could not save. This layout lasts for this session.')).toBeVisible();
    await button(page, 'Close').click();
    const custom = button(page, 'Shortcut 1 Ellipse');
    await expect(custom).toBeVisible();
    for (const style of ['Simple', 'Advanced']) {
        await openEditorSettings(page);
        await button(page, 'Workspace layout').click();
        await button(page, style).click();
        await button(page, 'Apply layout').click();
        await button(page, 'Close').click();
        await expect(custom).toHaveCount(style === 'Simple' ? 0 : 1);
    }
});

test('show changed pins as custom and allow restoring the original preset in one selection', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    await advanced(page, 'Sculptor');
    const first = page.getByLabel('Create shortcut 1');
    await first.selectOption('Smooth');
    await expect(page.getByLabel('Create shortcut 3')).toHaveValue('Raise');
    const preset = page.getByLabel('Workspace preset');
    await expect(preset).toHaveValue('Custom', { timeout: 1200 });
    await preset.selectOption('Sculptor');
    await expect(first).toHaveValue('Raise');
    await expect(page.getByLabel('Create shortcut 3')).toHaveValue('Smooth');
    await page.keyboard.press('Escape');
    await expect(button(page, 'Workspace layout')).toBeVisible();
});

test('returning from the model editor keeps the default build layout closed', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await expect(button(page, 'Create game')).toBeVisible();
    await button(page, 'Create').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
    await button(page, 'Build').click();
    await expect(button(page, 'Games')).toBeVisible({ timeout: 1500 });
    await expect(button(page, 'Create game')).toHaveCount(0);
});
test('explorer can select, clear and reselect an object without starting placement', async ({ page }) => {
    await page.goto('/#studio');
    await openEditorSettings(page);
    await advanced(page, 'Explorer');
    await apply(page);
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    await button(page, 'Shortcut 3 Deselect').click();
    await expect(button(page, 'Shortcut 3 Deselect')).toBeDisabled();
    await button(page, 'Shortcut 2 Previous').click();
    await expect(button(page, 'Creation 1')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Shortcut 3 Deselect').click();
    await button(page, 'Shortcut 1 Next object').click();
    await expect(button(page, 'Creation 1')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Place')).toHaveCount(0);
});

test('pinned mirror adds and removes horizontal symmetry without losing the chosen vertical axis', async ({ page }) => {
    await page.goto('/#studio');
    await openEditorSettings(page);
    await advanced(page, 'Sculptor');
    await apply(page);
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Drawing options').click();
    const symmetry = page.getByLabel('Drawing symmetry');
    await symmetry.selectOption('Top and bottom');
    await button(page, 'Done').click();
    for (const expected of ['Both', 'Top and bottom']) {
        await button(page, 'Shortcut 1 Mirror').click();
        await button(page, 'Drawing options').click();
        await expect(symmetry).toHaveValue(expected, { timeout: 1200 });
        await button(page, 'Done').click();
    }
});

for (const [width, height] of [[844, 390], [568, 320]]) {
    test('keep Create pins and actions usable beside the model at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.goto('/');
        await button(page, 'Settings').click();
        await advanced(page, 'Sculptor');
        await apply(page);
        await button(page, 'Start drawing').click();
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
        await button(page, 'Make 3D').click();

        const categories = ['Shape', 'Paint', 'Parts', 'Powers'];
        const bounds = () => Promise.all(categories.map((name) => button(page, name).boundingBox()));
        const smooth = button(page, 'Shortcut 3 Smooth');
        await expect(smooth).toBeVisible();
        const initial = await bounds();
        for (const state of ['entry', 'Shape', 'Expand tools']) {
            if (state !== 'entry') {
                await button(page, state).click();
            }
            expect(await bounds()).toEqual(initial);
            const model = (await page.getByLabel('Creation workshop', { exact: true }).boundingBox())!;
            expect.soft(model.width, state).toBeGreaterThanOrEqual(80);
            const names = [
                'Shortcut 1 Raise',
                'Shortcut 2 Carve',
                'Shortcut 3 Smooth',
                'Place in world',
                'Bring to life'
            ];
            for (const name of names) {
                const reachable = await button(page, name).evaluate((node) => {
                    const { x, y, width, height } = node.getBoundingClientRect();
                    return width >= 44 && height >= 44 &&
                        [4, height / 2, height - 4].every((offset) =>
                            node.contains(document.elementFromPoint(x + width / 2, y + offset))
                        );
                });
                expect.soft(reachable, state + ' ' + name).toBe(true);
            }
        }
        await smooth.click();
        await expect(button(page, 'Smooth')).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Place in world').click();
        await expect(button(page, 'Place')).toBeVisible();
    });
}
