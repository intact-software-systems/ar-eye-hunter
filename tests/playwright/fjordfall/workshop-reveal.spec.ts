import { expect, test } from '@playwright/test';

import { button } from './studio-controls.ts';

test('Make 3D starts with the workshop backdrop even on the first frame', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await page.evaluate(() => {
        // Read the first rendered sky before another draw or browser compositing discards it.
        const clear = WebGL2RenderingContext.prototype.clear;
        let started = false;
        function sample(gl: WebGL2RenderingContext, canvas: HTMLCanvasElement) {
            if (canvas.dataset.firstSky) {
                return;
            }
            const pixel = new Uint8Array(4);
            gl.readPixels(4, gl.drawingBufferHeight - 5, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
            if (pixel[0] || pixel[1] || pixel[2]) {
                canvas.dataset.firstSky = Array.from(pixel).join(',');
                WebGL2RenderingContext.prototype.clear = clear;
            }
        }
        WebGL2RenderingContext.prototype.clear = function (mask) {
            const canvas = this.canvas;
            if (
                canvas instanceof HTMLCanvasElement && canvas.isConnected &&
                !this.getParameter(this.FRAMEBUFFER_BINDING)
            ) {
                if (started) {
                    sample(this, canvas);
                }
                started = true;
                queueMicrotask(() => sample(this, canvas));
            }
            clear.call(this, mask);
        };
    });
    await button(page, 'Make 3D').click();
    const workshop = page.getByLabel('Creation workshop', { exact: true });
    await expect(workshop).toHaveAttribute('data-first-sky', /.+/);
    const sky = await workshop.getAttribute('data-first-sky');
    const [red, , blue] = sky!.split(',').map(Number);
    expect(blue, 'Workshop blue sky instead of the orange world horizon ' + sky).toBeGreaterThan(red);
});

test('add Drive after keeping Fly and preview swimming without replacing either', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Fly', 'Keep for later', 'Bring to life']) {
        await button(page, name).click();
    }
    const picker = page.getByRole('dialog', { name: 'Bring to life' });
    await expect(button(page, 'Drive')).toBeInViewport();
    await expect(picker.getByRole('alert')).toHaveCount(0);
    await expect(picker.getByLabel('Swimming preview')).toBeVisible();
    await button(page, 'Pause preview').click();
    await expect(button(page, 'Resume preview')).toBeVisible();
    await button(page, 'Drive').click();
    await expect(page.getByLabel('Drive preview')).toBeVisible();
    await button(page, 'Keep for later').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Swim').click();
    await expect(picker.getByRole('alert')).toHaveCount(0);
    await expect(button(page, 'Choose world')).toBeEnabled();
    await button(page, 'Back').click();
    await expect(picker.getByRole('alert')).toHaveCount(0);
    await button(page, 'Cancel').click();
    await button(page, 'Powers').click();
    await button(page, 'Abilities').click();
    for (const name of ['Fly', 'Drive']) {
        await expect(button(page, name)).toHaveAttribute('aria-pressed', 'true');
    }
});
