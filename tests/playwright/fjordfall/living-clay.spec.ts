import { expect, test, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer } from 'vite';

let server: PreviewServer;
let directory: string;
let island: string;
test.beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'clay-v3-'));
    const configFile = resolve(import.meta.dirname, '../../../apps/fjordfall/living-clay/vite.config.ts');
    const config = { configFile, build: { outDir: directory }, logLevel: 'error' as const };
    await build(config);
    server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } });
    island = server.resolvedUrls!.local[0];
});
test.afterAll(async () => {
    if (server) {
        await server.close();
    }
    if (directory) {
        await rm(directory, { recursive: true, force: true });
    }
});

test('explore the island and open clay without a network', async ({ page, context }) => {
    await page.goto(island);
    await expect(page.getByText('Ready offline', { exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('home.png') });
    await context.setOffline(true);
    await page.reload();
    await click(page, 'Draw a friend');
    const { width, height } = page.viewportSize()!;
    const radius = Math.min(width, height) * .18;
    for (let i = 0; i <= 32; i++) {
        const angle = i * Math.PI / 16;
        await page.mouse.move(width / 2 + radius * Math.cos(angle), height / 2 + radius * Math.sin(angle));
        if (!i) {
            await page.mouse.down();
        }
    }
    await page.mouse.up();
    await click(page, 'Suggest wings');
    await click(page, 'Keep wings');
    await page.screenshot({ path: test.info().outputPath('clay.png') });
    await click(page, 'Wake up');
    await page.screenshot({ path: test.info().outputPath('trip.png') });
    await click(page, 'Show me');
    await expect(page.getByRole('button', { name: 'Add wings' })).toHaveCount(0);
    await expect(page.getByText('Tap the flower, or choose Fly across.')).toBeVisible();
    await click(page, 'Fly across');
    await expect(page.getByText('Flower found!', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await click(page, 'Return home');
    await click(page, 'Shape friend');
    await click(page, 'Undo');
    await click(page, 'Back together');
    await expect(page.getByRole('button', { name: 'Fly across' })).toHaveCount(0);
});

async function click(page: Page, name: string) {
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toBeInViewport({ ratio: .98 });
    await button.click();
}

test('offers alternatives for gestures and keeps a bridge reversible', async ({ page }) => {
    await page.goto(island);
    await click(page, 'Draw a friend');
    await click(page, 'Start with a blob');
    await click(page, 'Wake up');
    await click(page, 'Show me');
    await click(page, 'Build a bridge');
    await click(page, 'Walk across');
    await expect(page.getByText('Flower found!', { exact: true })).toBeVisible({ timeout: 20000 });
    await click(page, 'Undo');
    await expect(page.getByRole('button', { name: 'Shape friend' })).toBeVisible();
});

test('reshape directly and undo before waking the friend', async ({ page }) => {
    await page.goto(island);
    await click(page, 'Draw a friend');
    await click(page, 'Start with a blob');
    await expect(page.locator('canvas[data-moving]')).toHaveCount(0);
    const { width, height } = page.viewportSize()!;
    const unit = Math.min(width / 4.4, height / 4.55);
    await page.mouse.move(width / 2, height / 2 - .65 * unit);
    await page.mouse.down();
    await page.mouse.move(width / 2 + .3 * unit, height / 2 - 1.45 * unit, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByText('Stroke the surface to paint.', { exact: true })).toBeVisible();
    await click(page, 'Undo');
    await click(page, 'Wake up');
    await expect(page.getByRole('button', { name: 'Shape friend' })).toBeVisible();
});

test('a hold on the walking friend brings the same clay closer', async ({ page }) => {
    await page.goto(island);
    await click(page, 'Draw a friend');
    await click(page, 'Start with a blob');
    await click(page, 'Wake up');
    const { width, height } = page.viewportSize()!;
    const aspect = width / height;
    const portrait = aspect < .94;
    const unit = width / (portrait ? Math.max(11.4, 14.2 * aspect) : Math.max(18.7, 8.5 * aspect));
    const angle = portrait ? 1.22 : 0;
    const x = width / 2 - 4.2 * unit * Math.cos(angle);
    const y = height / 2 + unit * (4.2 * Math.sin(angle) * Math.sin(.76) - .34 * Math.cos(.76));
    await expect(page.getByText('♥')).toBeHidden();
    await expect(page.locator('canvas[data-moving]')).toHaveCount(0);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(page.getByText('Lift to shape your friend.')).toBeVisible({ timeout: 5000 });
    await page.mouse.up();
    await click(page, 'Back together');
    await expect(page.getByRole('button', { name: 'Shape friend' })).toBeVisible();
});

test('three lifts from water carry both across without wings', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(island);
    await click(page, 'Draw a friend');
    await click(page, 'Start with a blob');
    await click(page, 'Wake up');
    const { width, height } = page.viewportSize()!;
    for (let i = 0; i < 3; i++) {
        await page.mouse.move(width / 2, height * .52);
        await page.mouse.down();
        await page.mouse.move(width / 2, height * .52 - 38);
        await page.mouse.up();
    }
    await click(page, 'Walk across');
    await expect(page.getByText('Flower found!', { exact: true })).toBeVisible();
    await click(page, 'Undo');
    await expect(page.getByRole('button', { name: 'Return home' })).toHaveCount(0);
});

test('@chromium-touch second contact cancels a pull without leaving an undo step', async ({ page }) => {
    await page.goto(island);
    await click(page, 'Draw a friend');
    await click(page, 'Start with a blob');
    await expect(page.locator('canvas[data-moving]')).toHaveCount(0);
    const { width, height } = page.viewportSize()!;
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
    const start = { x: width * .5, y: height * .5, id: 1 };
    const end = { ...start, x: start.x + Math.min(width, height) * .33 };
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [end] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [end, { ...start, id: 2 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await click(page, 'Undo');
    await expect(page.getByRole('button', { name: 'Go back' })).toBeVisible();
    await click(page, 'Go back');
    await click(page, 'Wake up');
    await expect(page.getByRole('button', { name: 'Shape friend' })).toBeVisible();
});

test('new clay needs agreement before replacing a saved friend', async ({ page }) => {
    await page.goto(island);
    await click(page, 'Draw a friend');
    await click(page, 'Start with a blob');
    await click(page, 'Suggest wings');
    await click(page, 'Keep wings');
    await click(page, 'Show me');
    await click(page, 'Draw again');
    await click(page, 'Start with a blob');
    await click(page, 'Keep original');
    await click(page, 'Wake up');
    await click(page, 'Fly across');
});

test('a second finger on a button cancels a grab before the scene changes', async ({ page }) => {
    await page.goto(island);
    await click(page, 'Draw a friend');
    await click(page, 'Start with a blob');
    await expect(page.locator('canvas[data-moving]')).toHaveCount(0);
    const { width, height } = page.viewportSize()!;
    await page.mouse.move(width / 2, height / 2);
    await page.mouse.down();
    const wake = page.getByRole('button', { name: 'Wake up' });
    await wake.dispatchEvent('pointerdown', { pointerId: 9, pointerType: 'touch' });
    await wake.dispatchEvent('click');
    await page.mouse.move(width * .8, height * .25);
    await page.mouse.up();
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Shape friend' })).toBeVisible();
});

test('undo closes initial help without inventing a friend', async ({ page }) => {
    await page.goto(island);
    await click(page, 'Draw a friend');
    await click(page, 'Show me');
    await page.keyboard.press('Control+z');
    await expect(page.getByRole('button', { name: 'Start with a blob' })).toBeVisible({ timeout: 5000 });
    await expect(page.getByRole('button', { name: 'Wake up' })).toHaveCount(0);
});

test('learn by watching an ear grow, then mirror it and change your mind', async ({ page }) => {
    await page.goto(island);
    await click(page, 'Draw a friend');
    await click(page, 'Start with a blob');
    await click(page, 'Show me');
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1500));
    await page.getByRole('button', { name: 'Grow an ear' }).dispatchEvent('click');
    await page.clock.fastForward(100);
    const ring = page.locator('#trace circle');
    await expect(ring).toBeVisible();
    const start = Number(await ring.getAttribute('cy'));
    await page.clock.fastForward(400);
    expect(Number(await ring.getAttribute('cy'))).toBeLessThan(start);
    await page.getByRole('button', { name: 'Go back' }).dispatchEvent('click');
    await expect(ring).toBeHidden();
    await page.clock.resume();
    await expect(page.getByRole('button', { name: 'Suggest wings' })).toBeVisible();
    await click(page, 'Show me');
    await click(page, 'Grow an ear');
    await expect(page.getByRole('button', { name: 'Keep ear' })).toBeEnabled();
    await click(page, 'Keep ear');
    await click(page, 'Suggest another ear');
    await page.reload();
    await click(page, 'Suggest another ear');
    await click(page, 'Keep another ear');
    await click(page, 'Undo');
    await expect(page.getByRole('button', { name: 'Suggest another ear' })).toBeVisible();
});

test('recover a crossed loop without losing the sketch or the saved friend', async ({ page }) => {
    await page.goto(island);
    await click(page, 'Draw a friend');
    await click(page, 'Start with a blob');
    await click(page, 'Show me');
    await click(page, 'Draw again');
    const { width, height } = page.viewportSize()!;
    const r = Math.min(width, height) * .18;
    const x = width / 2, y = height / 2;
    await page.mouse.move(x - r, y - r);
    await page.mouse.down();
    for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        await page.mouse.move(x + dx * r, y + dy * r, { steps: 4 });
    }
    await page.mouse.up();
    const sketch = page.locator('#trace polyline').first();
    await expect(sketch).toBeVisible();
    const original = await sketch.getAttribute('points');
    await click(page, 'Show me');
    await click(page, 'Show me');
    await expect(sketch).toHaveAttribute('points', original!);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await click(page, 'Show me');
    await click(page, 'Show a loop');
    await expect(page.getByRole('button', { name: 'Show a loop' })).toBeHidden();
    await expect(sketch).toHaveAttribute('points', original!);
    await page.keyboard.press('Escape');
    await expect(sketch).toHaveAttribute('points', original!);
    await click(page, 'Show me');
    await page.keyboard.press('Control+z');
    await expect(page.getByRole('button', { name: 'Show a loop' })).toBeHidden();
    await expect(sketch).toHaveAttribute('points', original!);
    await click(page, 'Try outer shape');
    await click(page, 'Back to sketch');
    await expect(sketch).toHaveAttribute('points', original!);
    await click(page, 'Try outer shape');
    await click(page, 'Keep original');
    await click(page, 'Wake up');
});
