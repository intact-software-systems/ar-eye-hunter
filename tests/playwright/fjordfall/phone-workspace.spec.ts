import { expect, test, type Page } from '@playwright/test';
import { button, picture } from './studio-controls.ts';

async function checkModes(page: Page, active: string) {
    const navigation = page.getByRole('navigation');
    const { width, height } = page.viewportSize()!;
    for (const name of ['Draw', 'Create', 'Build', 'Help']) {
        const tab = navigation.getByRole('button', { name, exact: true });
        await expect(tab).toBeInViewport({ ratio: 1 });
        const bounds = (await tab.boundingBox())!;
        expect(bounds.y + bounds.height).toBeGreaterThan(height - 16);
        expect(bounds.height).toBeGreaterThanOrEqual(44);
        expect(bounds.width).toBeGreaterThanOrEqual(44);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
        if (name === active) {
            await expect(tab).toHaveAttribute('aria-pressed', 'true');
        }
    }
}

test('keep phone navigation below the drawing, workshop and world when rotating', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await checkModes(page, 'Draw');
    await expect(button(page, 'Make 3D')).toBeInViewport({ ratio: 1 });
    await picture(page, 'bottom-draw');
    await button(page, 'Make 3D').click();
    await checkModes(page, 'Create');
    await button(page, 'Expand tools').click();
    await expect(button(page, 'Bring to life')).toBeInViewport({ ratio: 1 });
    await button(page, 'Shrink tools').click();
    await picture(page, 'bottom-create');
    await page.setViewportSize({ width: 844, height: 390 });
    await checkModes(page, 'Create');
    await expect(button(page, 'Place in world')).toBeInViewport({ ratio: 1 });
    await button(page, 'Place in world').click();
    await checkModes(page, 'Build');
    await picture(page, 'bottom-landscape');
    await button(page, 'Place').click();
    await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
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
    for (const name of ['Try the trout', 'Make 3D', 'Place in world']) {
        await button(page, name).click();
    }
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
    for (const name of ['Try the trout', 'Make 3D', 'Place in world']) {
        await button(page, name).click();
    }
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
    await button(page, 'Show tools').click();
    await x.fill('0');
    await expect(reason).toHaveCount(0);
    await button(page, 'Hide tools').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Creation 1')).toBeVisible();
});

test('keep the guided fish and navigation reachable on a short phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await button(page, 'Help').click();
    await page.getByRole('searchbox').fill('Fish');
    await button(page, 'Start fish').click();
    await button(page, 'Make 3D').click();
    for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(size);
        await picture(page, 'guided-' + size.width);
        await checkModes(page, 'Create');
        await expect(button(page, 'Bring to life')).toBeInViewport({ ratio: 1, timeout: 1000 });
        await expect(page.getByTitle('Dismiss adventure')).toBeInViewport({ ratio: 1 });
        const canvas = page.getByLabel('Creation workshop', { exact: true });
        const visible = await canvas.evaluate((node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return height >= 64 && document.elementFromPoint(x + width / 2, y + height / 2) === node;
        });
        expect(visible).toBe(true);
        const zoom = (await button(page, 'Zoom out').boundingBox())!;
        const turn = (await button(page, 'Turn forward left').boundingBox())!;
        expect.soft(zoom.x + zoom.width).toBeLessThanOrEqual(turn.x);
        const model = (await canvas.boundingBox())!;
        expect.soft(model.y + model.height).toBeLessThanOrEqual(turn.y);
    }
});

test('return from an expanded phone panel after rotation without losing the selected tool', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Paint', 'Expand tools']) {
        await button(page, name).click();
    }
    const panel = page.getByRole('complementary');
    for (const size of [{ width: 844, height: 390 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(size);
        const shrink = button(page, 'Shrink tools');
        await expect(shrink).toBeInViewport({ ratio: 1, timeout: 1200 });
        await checkModes(page, 'Create');
        const wide = (await panel.boundingBox())!.width;
        await expect(button(page, 'Bring to life')).toBeInViewport({ ratio: 1 });
        const tools = page.getByRole('button', { name: 'Shape', exact: true });
        await tools.scrollIntoViewIfNeeded();
        await expect(tools).toBeInViewport({ ratio: 1 });
        await expect(page.getByLabel('Object name')).toBeInViewport({ ratio: 1, timeout: 1200 });
        await picture(page, 'expanded-' + size.width);
        await shrink.click();
        expect((await panel.boundingBox())!.width).toBeLessThan(wide);
        await expect(button(page, 'Paint')).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Expand tools').click();
    }
    await button(page, 'Place in world').click();
    await button(page, 'Expand tools').click();
    await expect(button(page, 'Cancel')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Place')).toBeInViewport({ ratio: 1 });
    await button(page, 'Shrink tools').click();
    await button(page, 'Hide tools').click();
    await button(page, 'Show tools').click();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Paint')).toHaveAttribute('aria-pressed', 'true');
});
