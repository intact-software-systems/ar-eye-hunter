import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';

import { button, placementPrecision } from './studio-controls.ts';

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
});

for (const mode of ['Create', 'Build']) {
    test(mode + ' expanded tray fits above a visual viewport keyboard and recovers', async ({ page }) => {
        if (mode === 'Create') {
            await button(page, 'Paint').click();
        }
        else {
            await button(page, 'Place in world').click();
            await placementPrecision(page);
        }
        await button(page, 'Expand tools').click();
        const field = mode === 'Create'
            ? page.getByLabel('Object name')
            : page.getByRole('spinbutton', { name: 'X', exact: true });
        const action = button(page, mode === 'Create' ? 'Play in world' : 'Place');
        await field.click();
        const bottom = () => action.evaluate((element) => element.getBoundingClientRect().bottom);
        const height = () => page.getByRole('complementary').evaluate((tray) => tray.clientHeight);
        const expanded = await height();
        const original = await bottom();
        expect(original).toBeGreaterThan(320);
        await resizeVisualViewport(page, 320);
        await expect.poll(bottom, { timeout: 2000 }).toBeLessThanOrEqual(320);
        await expect(field).toBeFocused();
        for (const control of [field, action, button(page, 'Shrink tools')]) {
            await expect.poll(() => reachable(control), { timeout: 2000 }).toBe(true);
        }
        await resizeVisualViewport(page, 568);
        await expect.poll(bottom).toBe(original);
        await expect.poll(height).toBe(expanded);
        await expect(field).toBeFocused();
        await expect(button(page, 'Shrink tools')).toBeVisible();
    });

    test(mode + ' tray snaps between three sizes without activating the dragged button', async ({ page }) => {
        if (mode === 'Build') {
            await button(page, 'Place in world').click();
            await button(page, 'Place').click();
            await button(page, 'Build tools').click();
            await button(page, 'Hide tools').click();
        }
        const toggle = button(page, mode === 'Create' ? 'Paint' : 'Show tools');
        const tray = page.getByRole('complementary');
        const height = () => tray.evaluate((element) => element.clientHeight);
        const compact = await height();
        await drag(page, toggle, -80);
        await expect.poll(height, { timeout: 2000 }).toBeGreaterThan(compact);
        const working = await height();
        await drag(page, button(page, 'Hide tools'), -80);
        await expect.poll(height).toBeGreaterThan(working);
        await button(page, 'Shrink tools').press('Enter');
        await expect.poll(height).toBe(working);
        await button(page, 'Expand tools').click();
        await drag(page, button(page, 'Hide tools'), 80);
        await expect.poll(height).toBe(working);
        await drag(page, button(page, 'Hide tools'), 80);
        await expect.poll(height).toBe(compact);
        await toggle.press('Space');
        await expect.poll(height).toBe(working);
    });
}

test('keep the scene available beside expanded landscape tools', async ({ page }) => {
    await button(page, 'Place in world').click();
    await button(page, 'More tools').click();
    await page.setViewportSize({ width: 568, height: 320 });
    await button(page, 'Expand tools').click();
    await expect(page.getByLabel('Fjordfall landscape')).toBeVisible({ timeout: 2000 });
    await expect(button(page, 'Place')).toBeInViewport({ ratio: 1 });
});

test('keep Amount and Save rule reachable together when the keyboard reduces available height', async ({ page }) => {
    for (const name of ['Place in world', 'Place', 'Build tools', 'Advanced rules · 0', 'Add rule']) {
        await button(page, name).click();
    }
    await page.getByLabel('When').selectOption('Touch begins');
    await page.getByLabel('Then').selectOption('Add count');
    const amount = page.getByLabel('Amount', { exact: true });
    await amount.click();
    await page.setViewportSize({ width: 320, height: 320 });
    await expect(amount).toBeFocused();
    await expect.poll(() => reachable(amount), { timeout: 2000 }).toBe(true);
    const save = button(page, 'Save rule');
    await expect.poll(() => reachable(save), { timeout: 2000 }).toBe(true);
    await save.click();
    await expect(page.getByText('When I touch this creation, add 1 to the count on Creation 1.')).toBeVisible();
});

async function resizeVisualViewport(page: Page, height: number) {
    await page.evaluate((height) => {
        const viewport = window.visualViewport!;
        Object.defineProperty(viewport, 'height', { configurable: true, value: height });
        viewport.dispatchEvent(new Event('resize'));
    }, height);
}

async function drag(page: Page, control: Locator, delta: number) {
    const { x, y, width, height } = (await control.boundingBox())!;
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2, y + height / 2 + delta, { steps: 8 });
    await page.mouse.up();
}

function reachable(control: Locator) {
    return control.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return height >= 44 &&
            [y + 1, y + height - 1].every((row) => element.contains(document.elementFromPoint(x + width / 2, row)));
    });
}

test('keep the rule footer and all Create categories tappable together', async ({ page }) => {
    for (const name of ['Powers', 'Abilities', 'Advanced rules · 0', 'Add rule']) {
        await button(page, name).click();
    }
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(viewport);
        for (const mode of ['Form', 'Logic blocks', 'Expand tools']) {
            await button(page, mode).click();
            for (const name of ['Shape', 'Paint', 'Parts', 'Powers', 'Cancel', 'Try rule', 'Save rule']) {
                expect.soft(await reachable(button(page, name)), viewport.width + ' ' + mode + ' ' + name).toBe(true);
            }
        }
        await button(page, 'Shrink tools').click();
    }
    await button(page, 'Cancel').click();
    await button(page, 'Add rule').click();
    await page.getByLabel('When').selectOption('Touch begins');
    await page.getByLabel('Then').selectOption('Add count');
    await button(page, 'Save rule').click();
    await expect(button(page, 'Edit rule')).toBeVisible();
    await button(page, 'Paint').click();
    await expect(page.getByLabel('Object name')).toBeVisible();
});

test('keep room for the model and the shape picker on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    const model = page.getByLabel('Creation workshop', { exact: true });
    expect((await model.boundingBox())!.height).toBeGreaterThanOrEqual(370);
    await expect(page.getByLabel('Shape preset')).toBeInViewport({ ratio: .99, timeout: 2000 });
});

test('show the first setting when opening workshop controls', async ({ page }) => {
    await button(page, 'Powers').click();
    await page.getByText('Autonomous behavior', { exact: true }).click();
    await expect.soft(page.getByRole('combobox', { name: 'Behavior', exact: true })).toBeInViewport({
        ratio: .99,
        timeout: 1500
    });
    await button(page, 'Animate').click();
    for (const name of ['Motor', 'Hinge']) {
        await button(page, name).click();
        await expect.soft(page.getByLabel('Turn around')).toBeInViewport({ ratio: .99, timeout: 1500 });
        await button(page, 'Cancel').click();
    }
});

test('show paint choices when opening Surface effects in expanded Paint', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await button(page, 'Paint').click();
    await button(page, 'Expand tools').click();
    await page.getByText('Surface effects', { exact: true }).click();
    await expect(page.getByLabel('Paint to animate')).toBeInViewport({ ratio: .99, timeout: 1500 });
});
test('tray controls sit with category tabs, leaving the first row for settings', async ({ page }) => {
    await button(page, 'Shape').click();
    for (const [width, height] of [[1366, 768], [390, 844], [320, 568]]) {
        await page.setViewportSize({ width, height });
        const shape = (await button(page, 'Shape').boundingBox())!;
        for (const name of ['Hide tools', 'Expand tools']) {
            const control = button(page, name);
            const box = (await control.boundingBox())!;
            expect(await reachable(control)).toBe(true);
            if (width > height) {
                expect(box.x).toBeGreaterThanOrEqual(shape.x - 1);
            }
            else {
                expect(box.y).toBe(shape.y);
            }
        }
    }
});
