import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    picture,
    place,
    placementPrecision
} from './studio-controls.ts';

async function checkModes(page: Page, active: string) {
    const navigation = page.getByRole('navigation');
    const { width, height } = page.viewportSize()!;
    const destinations = active === 'Draw'
        ? ['Place drawing', 'Build', 'Guide']
        : ['Draw', 'Create', 'Build', 'Guide'];
    for (const name of destinations) {
        const tab = navigation.getByRole('button', { name: name === 'Create' ? 'Create 3D' : name, exact: true });
        await expect(tab).toBeInViewport({ ratio: 1 });
        const bounds = (await tab.boundingBox())!;
        if (active === 'Draw' && width > height) {
            expect(bounds.y).toBeLessThan(16);
        }
        else {
            expect(bounds.y + bounds.height).toBeGreaterThan(height - 16);
        }
        expect(bounds.height).toBeGreaterThanOrEqual(44);
        expect(bounds.width).toBeGreaterThanOrEqual(44);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
        if (name === active) {
            await expect(tab).toHaveAttribute('aria-pressed', 'true');
        }
    }
}

test('turn, shape and paint a draft, undo the paint and return from Play in world after rotation', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    await checkModes(page, 'Draw');
    await expect(button(page, 'Make 3D')).toBeInViewport({ ratio: 1 });
    await picture(page, 'bottom-draw');
    await button(page, 'Make 3D').click();
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    await expect(canvas).toBeVisible();
    await picture(page, 'bottom-create');
    await button(page, 'Camera').press('Enter');
    await button(page, 'Turn right').press('Space');
    await expect(page.getByLabel('Camera view', { exact: true })).toHaveText('Free');
    await page.keyboard.press('Escape');
    await expect(button(page, 'Camera')).toBeFocused();
    await button(page, 'Focus').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    const style = page.getByLabel('Shape preset');
    await style.selectOption('Round');
    await expect(style).toHaveValue('Round');
    await button(page, 'Paint').click();
    await button(page, 'Colour #56e5b4').click();
    await canvas.click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Redo')).toBeEnabled();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(button(page, 'Paint')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Play in world')).toBeInViewport({ ratio: 1 });
    await button(page, 'Play in world').click();
    await expect(page.getByRole('dialog', { name: 'Play in world' })).toBeVisible();
    await button(page, 'Cancel').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await expect(style).toHaveValue('Round');
    await button(page, 'Draw').click();
    await button(page, 'More tools').click();
    await checkModes(page, 'Draw');
});

test('keep navigation at the screen edge after placing an inert copy', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Place in world')).toBeInViewport({ ratio: 1 });
    await button(page, 'Place in world').click();
    await button(page, 'More tools').click();
    await checkModes(page, 'Build');
    await picture(page, 'bottom-landscape');
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
    await button(page, 'More tools').click();
    await checkModes(page, 'Draw');
    await expect(button(page, 'Make 3D')).toBeInViewport({ ratio: 1 });
    await button(page, 'Help').click();
    await expect(page.getByRole('dialog', { name: 'Field guide' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 820, height: 1180 });
    expect((await button(page, 'Build').boundingBox())!.y).toBeLessThan(80);
});

test('keep Place and Cancel in reach above phone navigation while adjusting the object', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Place in world']) {
        await button(page, name).click();
    }
    await placementPrecision(page);
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 568 }]) {
        await page.setViewportSize(viewport);
        const grid = page.getByLabel('Grid snap');
        await grid.scrollIntoViewIfNeeded();
        await expect(grid).toBeInViewport({ ratio: 1 });
        for (const name of ['Place', 'Cancel', 'Hide tools']) {
            await expect(button(page, name)).toBeInViewport({ ratio: 1, timeout: 1300 });
        }
        if (viewport.width === 390) {
            await picture(page, 'bottom-place');
        }
    }
    await button(page, 'Cancel').click();
    await expect(button(page, 'Place in world')).toBeInViewport({ ratio: 1 });
});

test('explain disabled placement next to the action even when the phone sheet is collapsed', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Place in world']) {
        await button(page, name).click();
    }
    await placementPrecision(page);
    const x = page.getByRole('spinbutton', { name: 'X', exact: true });
    await x.fill('35');
    const reason = page.getByText('Place entirely on the banks or bridge.');
    await expect(button(page, 'Place')).toBeDisabled();
    await expect.soft(reason).toBeInViewport({ ratio: 1, timeout: 1000 });
    await button(page, 'Hide tools').click();
    await expect.soft(reason).toBeInViewport({ ratio: 1, timeout: 1000 });
    await expect(button(page, 'Place')).toBeInViewport({ ratio: 1, timeout: 1000 });
    await picture(page, 'bottom-invalid');
    await page.setViewportSize({ width: 568, height: 320 });
    await expect.soft(reason).toBeInViewport({ ratio: 1, timeout: 1000 });
    await expect.soft(button(page, 'Cancel')).toBeInViewport({ ratio: 1, timeout: 1000 });
    await placementPrecision(page);
    await x.fill('0');
    await expect(reason).toHaveCount(0);
    await button(page, 'Hide tools').click();
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    await expect(button(page, 'Creation 1')).toBeVisible();
});

test('keep the guided fish and navigation reachable on a short phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await button(page, 'More tools').click();
    await button(page, 'Help').click();
    await page.getByRole('searchbox').fill('Fish');
    await button(page, 'Start fish').click();
    await button(page, 'Make 3D').click();
    for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(size);
        await picture(page, 'guided-' + size.width);
        await expect(button(page, 'Draw')).toBeInViewport({ ratio: 1 });
        await expect(button(page, 'Play in world')).toBeInViewport({ ratio: 1, timeout: 1000 });
        await expect(page.getByTitle('Dismiss adventure')).toBeInViewport({ ratio: 1 });
        const canvas = page.getByLabel('Creation workshop', { exact: true });
        const visible = await canvas.evaluate((node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return height >= 64 && document.elementFromPoint(x + width / 2, y + height / 2) === node;
        });
        expect(visible).toBe(true);
        await expect(button(page, 'Camera')).toBeInViewport({ ratio: 1 });
        await expect(button(page, 'Focus')).toBeInViewport({ ratio: 1 });
    }
});

test('return from an expanded phone panel after rotation without losing the selected tool', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Paint']) {
        await button(page, name).click();
    }
    const panel = page.getByRole('complementary');
    for (const size of [{ width: 844, height: 390 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(size);
        const hide = button(page, 'Hide tools');
        await expect(hide).toBeInViewport({ ratio: 1 });
        const wide = (await panel.boundingBox())!.width;
        await expect(button(page, 'Play in world')).toBeInViewport({ ratio: 1 });
        await expect(button(page, 'Shape')).toBeInViewport({ ratio: 1 });
        await expect(page.getByLabel('Object name')).toBeInViewport({ ratio: 1, timeout: 1200 });
        await picture(page, 'expanded-' + size.width);
        await hide.click();
        expect((await panel.boundingBox())!.width).toBeLessThan(wide);
        await expect(button(page, 'Paint')).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Paint').click();
        await expect(button(page, 'Colour #56e5b4')).toBeVisible();
    }
    await button(page, 'Place in world').click();
    await button(page, 'More tools').click();
    await button(page, 'Expand tools').click();
    await expect(button(page, 'Cancel')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Place')).toBeInViewport({ ratio: 1 });
    await button(page, 'Shrink tools').click();
    await button(page, 'Hide tools').click();
    await button(page, 'More tools').click();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Paint')).toHaveAttribute('aria-pressed', 'true');
});

test.describe('short phone Build tray', () => {
    test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.goto('/#studio');
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
        await place(page);
        await expect(button(page, 'Saved')).toBeVisible();
        await expect(button(page, 'Creation 1')).toBeVisible();
    });

    test('expand and hide independently after scrolling', async ({ page }) => {
        await scrollBuildTools(page, 60);
        const expand = button(page, 'Expand tools');
        await expect(expand).toBeInViewport({ ratio: 1 });
        const { x, y, width, height } = (await expand.boundingBox())!;
        await page.mouse.click(x + width / 2, y + height / 2);
        await expect(button(page, 'Shrink tools')).toBeInViewport({ ratio: 1, timeout: 2000 });
        await button(page, 'Hide tools').click();
        await expect(button(page, 'Show tools')).toBeInViewport({ ratio: 1 });
    });

    test('reach Then above the rule actions after scrolling', async ({ page }) => {
        await button(page, 'Advanced rules · 0').click();
        await button(page, 'Add rule').click();
        const then = page.getByRole('combobox', { name: 'Then' });
        await then.scrollIntoViewIfNeeded();
        await scrollBuildTools(page, 24);
        await expect(then).toBeInViewport({ ratio: 1 });
        const { x, y, width, height } = (await then.boundingBox())!;
        await page.mouse.click(x + width / 2, y + height / 2);
        await expect(then).toBeFocused({ timeout: 2000 });
        await page.keyboard.press('Tab');
        await button(page, 'Save rule').scrollIntoViewIfNeeded();
        await expect(button(page, 'Save rule')).toBeInViewport({ ratio: 1 });
    });
});

test('restore project, save, history and mode controls when returning to each editor', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    const name = page.getByLabel('Object name');
    await name.fill('Harbour trout');
    await name.press('Enter');
    for (const action of ['Paint', 'Hide tools', 'Camera', 'Top', 'Done']) {
        await button(page, action).click();
    }

    for (const [width, height] of [[320, 568], [844, 390], [820, 1180], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        const frame = await readFrame(page, 'Create');
        const frames = new Map([['Create', frame]]);
        for (const mode of ['Draw', 'Build', 'Create', 'Draw', 'Build', 'Create']) {
            await button(page, mode).click();
            if (mode === 'Draw') {
                await button(page, 'More tools').click();
            }
            const positions = await readFrame(page, mode);
            if (frames.has(mode)) {
                expect(positions).toEqual(frames.get(mode));
            }
            frames.set(mode, positions);
        }
        await expect(name).toHaveValue('Harbour trout');
        await expect(button(page, 'Paint')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByLabel('Camera view', { exact: true })).toHaveText('Top');
    }
});

async function scrollBuildTools(page: Page, distance: number) {
    const moved = await page.getByRole('complementary').locator('.build-body').evaluate((panel, distance) => {
        const before = panel.scrollTop;
        panel.scrollTop += distance;
        return panel.scrollTop - before;
    }, distance);
    expect(moved).toBeGreaterThan(0);
}

async function readFrame(page: Page, active: string) {
    const banner = page.getByRole('banner');
    const positions = [];
    await expect(button(page, 'Saved')).toBeVisible();
    const destinations = active === 'Draw' ? ['Place drawing', 'Build'] : ['Draw', 'Create', 'Build'];
    for (const name of ['Worlds', 'Undo', 'Redo', 'Saved', ...destinations]) {
        const control = banner.getByRole('button', { name: name === 'Create' ? 'Create 3D' : name, exact: true });
        await expect(control).toBeInViewport({ ratio: 1, timeout: 2000 });
        if (name === active) {
            await expect(control).toHaveAttribute('aria-pressed', 'true');
        }
        positions.push(await control.boundingBox());
    }
    return positions;
}
