import {
    expect,
    test,
    type Locator
} from '@playwright/test';

import { addPageStyle } from '../page-headers/add-page-style.ts';
import { button, picture } from './studio-controls.ts';

test.use({ hasTouch: true, serviceWorkers: 'block' });

async function fits(control: Locator) {
    await expect(control).toBeInViewport({ ratio: 0.99 });
    const size = await control.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return {
            touchable: box.width >= 44 && box.height >= 44,
            readable: element instanceof HTMLInputElement ||
                (element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1),
            reachable: element.contains(hit)
        };
    });
    expect.soft(size, control.toString()).toEqual({ touchable: true, readable: true, reachable: true });
}

function visibleLines(element: Element) {
    const range = document.createRange();
    const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let lineCount = 0;
    while (text.nextNode()) {
        range.selectNodeContents(text.currentNode);
        for (const rect of range.getClientRects()) {
            const bottom = document.elementFromPoint(rect.x + rect.width / 2, rect.bottom - 2);
            if (!element.contains(bottom)) {
                return -1;
            }
            lineCount++;
        }
    }
    return lineCount;
}

for (const width of [480, 568]) {
    test('Paint keeps name, strokes and Test as is available at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 320 });
        if (width === 568) {
            await page.route('**/*.css', async (route) => {
                const response = await route.fetch();
                const body = (await response.text())
                    .replaceAll(/env\(safe-area-inset-(left|right)\)/g, '40px')
                    .replaceAll('env(safe-area-inset-bottom)', '20px');
                await route.fulfill({ response, body });
            });
        }
        await page.goto('/');
        for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Paint']) {
            await button(page, action).tap();
        }
        await expect(button(page, 'Saved')).toBeVisible();
        await picture(page, 'paint-' + width);
        await fits(page.getByLabel('Object name', { exact: true }));
        for (const action of ['Rectangle', 'Test as is', 'Choose spot']) {
            await fits(button(page, action));
        }
    });
}

test('Larger text stays inside paper tools and Wake controls', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (const action of ['Start drawing', 'Draw mine']) {
        await button(page, action).tap();
    }
    await page.getByLabel('Drawing canvas').tap();
    const saved = button(page, 'Saved');
    await expect(saved).toBeVisible();
    await picture(page, 'standard');
    await addPageStyle(page, 'button {font-size:20px !important}');
    for (const action of ['Home screen', 'Worlds', 'Saved', 'Enter world']) {
        await fits(button(page, action));
    }
    const lines = await saved.getByText('Saved').evaluate((label) => {
        const range = document.createRange();
        range.selectNodeContents(label);
        return range.getClientRects().length;
    });
    expect.soft(lines).toBe(1);
    expect.soft(await button(page, 'Paper contrast').evaluate(visibleLines)).toBe(1);
    for (const action of ['Paper contrast', 'Pencil', 'Eraser', 'More tools', 'Make 3D']) {
        await fits(button(page, action));
    }
    await picture(page, 'paper');
    await page.setViewportSize({ width: 568, height: 320 });
    await button(page, 'More tools').tap();
    await button(page, 'Pose').tap();
    const chooser = button(page, 'Choose how to play');
    await expect(chooser).toBeVisible();
    const box = (await chooser.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(568);
    await chooser.scrollIntoViewIfNeeded();
    await picture(page, 'wake');
    await fits(button(page, 'Choose how to play'));
});

test('large text leaves the workshop categories, Back and placement reachable after rotating', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, action).tap();
    }
    const name = page.getByLabel('Object name', { exact: true });
    const drawing = 'A rainbow trout swimming through the north fjord';
    await name.fill(drawing);
    await name.blur();
    await expect(button(page, 'Saved')).toBeVisible();
    await addPageStyle(page, 'button, input {font-size:20px !important}');
    for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }, { width: 480, height: 320 }]) {
        await page.setViewportSize(size);
        await picture(page, 'large-workshop-' + size.width);
        await fits(name);
        await expect(name).toHaveValue(drawing);
        for (
            const action of [
                'Home screen',
                'Saved',
                'Focus',
                'Camera',
                'Draw',
                'Create 3D',
                'Build',
                'Guide',
                'Test as is',
                'Shape',
                'Paint',
                'Parts',
                'Powers',
                'Back one stage',
                'Choose spot',
                'Change world · Fjordfall'
            ]
        ) {
            const control = button(page, action);
            await fits(control);
            const lines = await control.evaluate(visibleLines);
            expect.soft(lines, action).toBeGreaterThan(0);
            if (action === 'Saved' || action === 'Change world · Fjordfall' || action === 'Choose spot') {
                expect.soft(lines, action).toBeLessThanOrEqual(2);
            }
        }
        await button(page, 'Powers').tap();
        await expect(button(page, 'Abilities')).toBeVisible();
        await button(page, 'Back one stage').tap();
        await expect(button(page, 'Powers')).toHaveAttribute('aria-expanded', 'false');
    }
});

for (const selector of ['button', ':root, button']) {
    test('Focus fits the return hint and Painted side with large ' + selector, async ({ page }) => {
        await page.setViewportSize({ width: 480, height: 320 });
        await page.goto('/#studio');
        for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Shape']) {
            await button(page, name).tap();
        }
        await addPageStyle(page, selector + ' {font-size:20px !important}');
        await button(page, 'Focus').tap();
        const hint = page.getByRole('status', { name: 'Tap Painted side to see your drawing again.' });
        await expect(hint).toBeVisible();
        await picture(page, 'focus');
        const text = (await hint.boundingBox())!;
        const canvas = (await page.getByLabel('Creation workshop', { exact: true }).boundingBox())!;
        const side = (await button(page, 'Painted side').boundingBox())!;
        expect.soft(text.x).toBeGreaterThanOrEqual(side.x + side.width);
        expect.soft(text.x + text.width).toBeLessThanOrEqual(canvas.x + canvas.width);
        expect.soft(text.y).toBeGreaterThanOrEqual(canvas.y);
    });
}

test('enlarged Shape leaves the model and lower controls reachable after rotation', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Shape']) {
        await button(page, name).tap();
    }
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    const preview = button(page, 'Play in world').locator('small');
    await expect(preview).toHaveText('Preview moves', { useInnerText: true, timeout: 2000 });
    await picture(page, 'shape-normal');
    expect.soft((await canvas.boundingBox())!.height).toBeGreaterThan(844 / 2);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(preview).toHaveText('Preview moves', { useInnerText: true, timeout: 2000 });
    let right = 0;
    for (const name of ['Draw', 'Create 3D', 'Build', 'Guide', 'Test as is', 'Play in world']) {
        const control = button(page, name);
        await fits(control);
        const box = (await control.boundingBox())!;
        expect.soft(box.x - right, name).toBeGreaterThanOrEqual(8);
        right = box.x + box.width;
    }
    await addPageStyle(page, ':root {font-size:20px} button,label,input,summary {font-size:1rem !important}');
    for (const [width, height] of [[320, 568], [568, 320], [480, 320], [844, 390], [820, 1180]]) {
        await page.setViewportSize({ width, height });
        await picture(page, 'shape-large-' + width);
        if (width === 820) {
            await expect(preview).toHaveText('Preview moves Swim · Fly · Drive', { useInnerText: true });
        }
        const trial = (await button(page, 'Test as is').boundingBox())!;
        if (width === 844) {
            const life = button(page, 'Play in world');
            await expect(life.locator('svg')).toBeVisible();
            expect.soft(Math.abs((await life.boundingBox())!.y - trial.y)).toBeLessThanOrEqual(1);
        }
        const side = (await button(page, 'Painted side').boundingBox())!;
        expect.soft(trial.x >= side.x + side.width || trial.y >= side.y + side.height, String(width)).toBe(true);
        for (
            const name of [
                'Shape',
                'Powers',
                'Painted side',
                'Camera',
                'Focus',
                'Create 3D',
                'Guide',
                'Test as is',
                'Play in world',
                'Choose spot'
            ]
        ) {
            await fits(button(page, name));
            if (name === 'Choose spot') {
                const placement = button(page, name);
                const lines = await placement.evaluate(visibleLines);
                expect.soft(lines, name).toBeGreaterThan(0);
                expect.soft(lines, name + ' at ' + width).toBeLessThanOrEqual(2);
                await expect(placement).toHaveCSS('font-size', '20px');
            }
        }
        await fits(button(page, 'Blocky'));
        await fits(button(page, 'Smooth'));
        await fits(button(page, 'Draw in 3D'));
        await fits(button(page, 'Change shape'));
        await fits(button(page, 'Edit details'));
        await button(page, 'Edit details').tap();
        const sculpt = button(page, 'Sculpt');
        await sculpt.scrollIntoViewIfNeeded();
        await fits(sculpt);
        const round = button(page, 'Round thickness');
        await round.scrollIntoViewIfNeeded();
        await fits(round);
        await round.tap();
        await button(page, 'Cancel preview').tap();
    }
});
