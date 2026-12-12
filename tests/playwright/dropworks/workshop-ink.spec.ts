import { expect, test } from '@playwright/test';

import type { DrawingStroke } from '../../../apps/dropworks/src/drawing/ink.ts';
import { readBoundingBox } from './board-browser.ts';
import { readSavedDrawing } from './workshop-wire.ts';

test('rapid strokes stay visible and survive a pending finish or undo', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Play with friends' }).click();
    await page.getByRole('button', { name: 'Create room' }).click();
    await page.getByRole('button', { name: 'Hide QR code' }).click();
    await expect(page.locator('#room-status')).toContainText('1/4 players', { timeout: 20000 });
    const canvas = page.locator('#drawing');
    const rect = await readBoundingBox(canvas);
    await page.mouse.move(rect.x + rect.width / 3, rect.y + rect.height / 3);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 3);
    const held = Promise.withResolvers<void>();
    await page.route('**/groups/*/requests/*', async (route) => {
        await held.promise;
        await route.continue();
    });
    const brushAlpha = () =>
        canvas.evaluate((element: HTMLCanvasElement) => {
            const context = element.getContext('2d');
            if (context === null) {
                throw new Error('The drawing canvas has no 2D context.');
            }
            const x = Math.round(element.width * 5 / 12);
            const y = Math.round(element.height / 3);
            return context.getImageData(x, y, 1, 1).data[3];
        });
    try {
        await page.mouse.up();
        await expect(page.locator('#status')).toContainText(/confirming/i);
        await expect(canvas).toHaveCSS('opacity', '1');
        await expect.poll(brushAlpha).toBeGreaterThan(0);
        await expect(page.locator('#count')).toHaveText('0 shapes');
        await expect(page.locator('#drop')).toBeDisabled();
        await canvas.click({ position: { x: rect.width * .55, y: rect.height * .45 } });
        await expect(page.locator('#status')).toContainText('2 shapes');
        await expect(canvas).toHaveAttribute('aria-busy', 'true');
    }
    finally {
        held.resolve();
    }
    await expect(page.locator('#count')).toHaveText('2 shapes', { timeout: 20000 });
    await expect(canvas).toHaveCSS('opacity', '0');
    await expect(page.locator('#drop')).toBeEnabled();

    await page.unrouteAll({ behavior: 'wait' });
    const confirmUndo = Promise.withResolvers<void>();
    const undoCommitted = Promise.withResolvers<void>();
    const newStrokeCommitted = Promise.withResolvers<void>();
    await page.route('**/groups/*/requests/*', async (route) => {
        const response = await route.fetch();
        const drawing = readSavedDrawing(route.request());
        if (drawing?.strokes.length === 1 && drawing.reservations.length === 0) {
            undoCommitted.resolve();
            await confirmUndo.promise;
        }
        if (drawing?.strokes.length === 2) {
            newStrokeCommitted.resolve();
        }
        await route.fulfill({ response });
    });
    try {
        await page.locator('#undo').click();
        await undoCommitted.promise;
        await expect(page.locator('#status')).toHaveText('Confirming undo…');
        await expect(canvas).toHaveAttribute('aria-busy', 'true');
        await canvas.click({ position: { x: rect.width * .75, y: rect.height * .45 } });
        await expect(page.locator('#status')).toHaveText('Confirming your shape…');
    }
    finally {
        confirmUndo.resolve();
    }
    await newStrokeCommitted.promise;
    await expect(canvas).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('#count')).toHaveText('2 shapes');
});

test('sixteen full-length strokes survive initial activation, freeze, retry and reload', async ({ page }) => {
    test.setTimeout(120000);
    const seeds = new Map<number, readonly DrawingStroke[]>();
    page.on('response', (response) => {
        const drawing = response.request().method() === 'PUT' && response.ok()
            ? readSavedDrawing(response.request())
            : undefined;
        if (drawing?.sequence === 1) {
            seeds.set(drawing.attempt, drawing.strokes);
        }
    });
    await page.goto('/');
    const canvas = page.locator('#drawing');
    const rect = await readBoundingBox(canvas);
    for (let i = 0; i < 16; i++) {
        const x = rect.x + rect.width * (.635 + i % 4 * .088);
        const y = rect.y + rect.height * (.14 + Math.floor(i / 4) * .12);
        await page.mouse.move(x, y);
        await page.mouse.down();
        // A captured mouse supplies the endpoint events. Dispatch its dense samples
        // synchronously so thousands of separate automation round trips do not time out.
        await canvas.evaluate((element, { x, y, width, height }) => {
            for (let j = 1; j < 169; j++) {
                const row = Math.floor(j / 13);
                const column = row % 2 ? 12 - j % 13 : j % 13;
                element.dispatchEvent(
                    new PointerEvent('pointermove', {
                        pointerId: 1,
                        buttons: 1,
                        clientX: x + column * width * .0027,
                        clientY: y + row * height * .003 + j % 2 * height * .008
                    })
                );
            }
        }, { x, y, width: rect.width, height: rect.height });
        await page.mouse.up();
        await expect(page.locator('#count')).toHaveText(i === 0 ? '1 shape' : (i + 1) + ' shapes');
    }
    await expect(page.locator('#count')).toHaveText('16 shapes');
    await page.getByRole('button', { name: 'Play with friends' }).click();
    await page.getByRole('button', { name: 'Create room' }).click();
    await page.getByRole('button', { name: 'Hide QR code' }).click();
    await expect(page.locator('#room-status')).toContainText('1/4 players', { timeout: 20000 });
    await expect.poll(() => seeds.get(1)?.map((stroke) => stroke.packed.length)).toEqual(Array(16).fill(288));
    await page.getByRole('button', { name: 'Ready to drop' }).click();
    await expect(page.locator('#phase')).toHaveText(/Under way|Drop finished/);
    await page.getByRole('button', { name: 'Edit & retry' }).click();
    await expect(page.locator('#phase')).toHaveText('Drawing');
    await expect.poll(() => seeds.get(2)).toEqual(seeds.get(1));
    await page.reload();
    await page.locator('#multiplayer').click();
    await expect(page.locator('#count')).toHaveText('16 shapes', { timeout: 20000 });
    await expect(page.locator('#phase')).toHaveText('Drawing');
});

test('a hard workshop keeps a failed line confirmation visible', async ({ page }) => {
    await page.goto('/');
    await page.locator('#challenge').selectOption('observatory');
    await page.locator('#difficulty').selectOption('hard');
    await page.getByRole('button', { name: 'Play with friends' }).click();
    await page.getByRole('button', { name: 'Create room' }).click();
    await page.getByRole('button', { name: 'Hide QR code' }).click();
    await expect(page.locator('#status')).toContainText('Your turn with the pen');
    await page.route('**/groups/*/requests/*', async (route) => {
        if (readSavedDrawing(route.request()) !== undefined) {
            await route.abort('failed');
        }
        else {
            await route.continue();
        }
    });
    await page.locator('#drawing').click();
    await expect(page.locator('#status')).toContainText('Shape not confirmed');
});
