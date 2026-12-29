import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test.use({ hasTouch: true });

async function rotate(page: Page) {
    const { width, height } = page.viewportSize()!;
    await page.setViewportSize({ width: height, height: width });
}

test('rotation releases Gas until a fresh press', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Rescue in a car').click();
    const gas = button(page, 'Gas');
    const speed = page.getByText(/^\d+ km\/h$/);
    await gas.hover();
    await page.mouse.down();
    await expect(speed).toHaveText(/^[1-9]/);
    await rotate(page);
    await expect(speed).toHaveText('0 km/h');
    await page.mouse.up();

    await gas.hover();
    await page.mouse.down();
    await expect(speed).toHaveText(/^[1-9]/);
    await page.mouse.up();
});

test('rotation cancels a pending pencil stroke and keeps the saved drawing', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const original = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();

    const paper = page.getByLabel('Drawing canvas');
    const box = (await paper.boundingBox())!;
    const step = Math.min(box.width, box.height) / 64;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 20 * step);
    await page.mouse.down();
    await rotate(page);
    const turned = (await paper.boundingBox())!;
    await page.mouse.move(turned.x + turned.width / 2, turned.y + turned.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.sketch).toEqual(original);
    await button(page, 'Close').click();

    await paper.click();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.sketch).not.toEqual(original);
});

for (const control of ['Movement stick', 'Fjordfall landscape']) {
    test('rotation ends the held drag on ' + control, async ({ page }) => {
        await page.goto('/');
        await button(page, 'Choose world').click();
        await button(page, 'Rescue in a car').click();
        const stick = button(page, 'Movement stick');
        await expect(stick).toBeVisible();
        const steering = control === 'Movement stick';
        const target = steering ? stick : page.getByLabel(control, { exact: true });
        const speed = page.getByText(/^\d+ km\/h$/);
        const pointer = await target.evaluateHandle((node) => {
            let id = -1;
            node.addEventListener('pointerdown', (event) => {
                if (event instanceof PointerEvent) {
                    id = event.pointerId;
                }
            });
            return { captured: () => node.hasPointerCapture(id) };
        });
        const captured = () => pointer.evaluate((drag) => drag.captured());
        const box = (await target.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height * (steering ? .12 : .5));
        await page.mouse.down();
        expect(await captured()).toBe(true);
        if (steering) {
            await expect(speed).toHaveText(/^[1-9]/);
        }

        await rotate(page);
        await expect.poll(captured).toBe(false);
        if (steering) {
            await expect(speed).toHaveText('0 km/h');
            await expect(stick.locator('span')).toHaveCSS('transform', 'none');
        }
        const turned = (await target.boundingBox())!;
        await page.mouse.move(turned.x + turned.width * .6, turned.y + turned.height * (steering ? .1 : .5), {
            steps: 6
        });
        expect(await captured()).toBe(false);
        if (steering) {
            await expect(stick.locator('span')).toHaveCSS('transform', 'none');
            await expect(speed).toHaveText('0 km/h');
        }
        await page.mouse.up();

        await page.mouse.down();
        expect(await captured()).toBe(true);
        if (steering) {
            await expect(speed).toHaveText(/^[1-9]/);
        }
        await page.mouse.up();
    });
}
