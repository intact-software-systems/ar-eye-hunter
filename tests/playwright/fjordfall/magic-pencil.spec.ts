import { expect, test, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer } from 'vite';

let server: PreviewServer;
let directory: string;
let island: string;
test.beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'pencil-'));
    const configFile = resolve(import.meta.dirname, '../../../apps/fjordfall/magic-pencil/vite.config.ts');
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

async function click(page: Page, name: string) {
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toBeInViewport({ ratio: .96 });
    await button.click();
}
async function loop(page: Page) {
    const { width, height } = page.viewportSize()!;
    const r = Math.min(width, height) * .18;
    for (let i = 0; i <= 24; i++) {
        const a = i * Math.PI / 12;
        await page.mouse.move(width / 2 + r * Math.cos(a), height / 2 + r * .76 * Math.sin(a));
        if (!i) {
            await page.mouse.down();
        }
    }
    await page.mouse.up();
}
async function shot(page: Page, name: string) {
    await page.screenshot({ path: test.info().outputPath(name + '.png') });
}
test('the pencil makes land, the boots walk and the same friend survives an offline visit', async ({ page, context }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(island);
    await expect(page.getByText('Ready offline', { exact: true })).toBeVisible();
    await expect(page.locator('canvas')).toHaveAttribute('data-camera', 'explore', { timeout: 3000 });
    await shot(page, 'home');
    await context.setOffline(true);
    await page.reload();
    await click(page, 'Pencil');
    await expect(page.locator('canvas')).toHaveAttribute('data-camera', 'draw');
    await shot(page, 'draw');
    await loop(page);
    await click(page, 'Raise island');
    await click(page, 'Walk across');
    await expect(page.getByRole('button', { name: 'Pencil', exact: true })).toBeEnabled();
    await shot(page, 'land');
    await click(page, 'Pencil');
    await loop(page);
    await click(page, 'Keep shape');
    await expect(page.locator('canvas')).toHaveAttribute('data-camera', 'sculpt');
    const { width, height } = page.viewportSize()!;
    await page.mouse.move(width / 2, height / 2);
    await page.mouse.down();
    await page.mouse.move(width / 2 + Math.min(width, height) * .09, height / 2 - 12);
    await expect(page.getByRole('status')).toHaveText('Painting');
    await page.mouse.up();
    await shot(page, 'sculpt');
    await click(page, 'Undo');
    await click(page, 'Bring to life');
    await expect(page.locator('canvas')).toHaveAttribute('data-camera', 'explore');
    await shot(page, 'friend');
    await click(page, 'Sketchbook');
    await click(page, 'Suggest wings');
    await click(page, 'Keep wings');
    await expect(page.locator('canvas')).toHaveAttribute('data-camera', 'close');
    await expect(page.locator('body')).toHaveCSS('background-repeat', 'no-repeat');
    await shot(page, 'book');
    await click(page, 'Done');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await click(page, 'Sketchbook');
    await expect(page.getByRole('button', { name: 'Suggest spots' })).toBeVisible();
    await click(page, 'Undo');
    await expect(page.getByRole('button', { name: 'Suggest wings' })).toBeVisible();
    await click(page, 'Done');
    await click(page, 'Walk home');
    await expect(page.getByRole('button', { name: 'Walk across' })).toBeEnabled();
    expect(errors).toEqual([]);
});
test('a preview can be dismissed and a second pointer cancels the first', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(island);
    await click(page, 'Pencil');
    await loop(page);
    await click(page, 'Cancel');
    await expect(page.getByRole('button', { name: 'Walk across' })).toHaveCount(0);
    const { width, height } = page.viewportSize()!;
    const session = await page.context().newCDPSession(page);
    const first = { x: width / 2, y: height / 2, id: 1 };
    const second = { x: width * .6, y: height * .6, id: 2 };
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
    for (let i = 1; i <= 16; i++) {
        const angle = i * Math.PI / 8;
        first.x = width / 2 + 60 * (Math.cos(angle) - 1);
        first.y = height / 2 + 60 * Math.sin(angle);
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [first] });
    }
    await expect(page.locator('polyline')).toHaveAttribute('points', /.+/);
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first, second] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('polyline')).not.toHaveAttribute('points', /.+/);
    await expect(page.getByRole('button', { name: 'Raise island' })).toHaveCount(0);
    await click(page, 'Put away');
    await click(page, 'Sketchbook');
    await click(page, 'Try a sketch');
    await click(page, 'Keep shape');
    await click(page, 'Suggest wings');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Suggest wings' })).toBeVisible();
    await click(page, 'Done');
    await expect(page.getByRole('button', { name: 'Pencil', exact: true })).toBeVisible();
});
test('close work follows the pencil and tolerates a shaky hold before bending', async ({ page }) => {
    await page.goto(island);
    await click(page, 'Sketchbook');
    await click(page, 'Try a sketch');
    await click(page, 'Keep shape');
    await expect(page.locator('canvas')).toHaveAttribute('data-camera', 'close');
    const { width, height } = page.viewportSize()!;
    const x = width / 2, y = height / 2;
    await shot(page, 'sketch');
    await page.mouse.click(x, y);
    await click(page, 'Undo');
    await expect(page.getByRole('button', { name: 'Try a sketch' })).toBeVisible({ timeout: 1000 });
    await click(page, 'Try a sketch');
    await click(page, 'Keep shape');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 3, y + 1);
    await expect(page.getByRole('status')).toContainText('Hold and drag', { timeout: 3000 });
    await page.mouse.move(x + 35, y - 20);
    await expect(page.getByRole('status')).toHaveText('Bending');
    await expect(page.locator('#nib')).toBeVisible({ timeout: 1000 });
    await shot(page, 'bend');
    await page.mouse.up();
    await click(page, 'Undo');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + Math.min(width, height) * .36, y - 10);
    await expect(page.getByRole('status')).toHaveText('Pulling');
    await page.mouse.up();
    await click(page, 'Undo');
    await expect(page.getByRole('button', { name: 'Bring to life' })).toBeVisible();
});

test('draw a house and an animal in parts, lift a wall and reopen both offline', async ({ page, context }) => {
    await page.goto(island);
    await expect(page.getByText('Ready offline', { exact: true })).toBeVisible();
    await context.setOffline(true);
    await click(page, 'Sketchbook');
    const { width, height } = page.viewportSize()!;
    const unit = Math.min(width, height) * .18;
    const x = width / 2, y = height / 2;
    async function line(coords: number[][]) {
        for (const [i, [u, v]] of coords.entries()) {
            await page.mouse.move(x + u * unit, y + v * unit);
            if (!i) {
                await page.mouse.down();
            }
        }
        await page.mouse.up();
    }
    await line([[-1, -.45], [1, -.45], [1, .9], [-1, .9], [-1, -.45]]);
    await line([[-1.2, -.45], [0, -1.3], [1.2, -.45], [-1.2, -.45]]);
    await line([[.55, -.74], [.55, -1.42], [.8, -1.42], [.8, -.69], [.55, -.74]]);
    await shot(page, 'plan');
    await click(page, 'Make 3D');
    await page.mouse.move(x, y + .25 * unit);
    await page.mouse.down();
    await page.mouse.move(x, y - .58 * unit, { steps: 4 });
    await expect(page.getByRole('status')).toContainText('Depth');
    await page.mouse.up();
    await shot(page, 'house');
    await click(page, 'New page');
    await loop(page);
    await line([[-.84, -.42], [-.88, -1.26], [-.22, -.64], [-.84, -.42]]);
    await line([[.84, -.42], [.88, -1.26], [.22, -.64], [.84, -.42]]);
    await click(page, 'Make 3D');
    await shot(page, 'animal');
    await click(page, 'Bring to life');
    await click(page, 'Done');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await click(page, 'Sketchbook');
    await expect(page.getByRole('button', { name: 'Rest' })).toBeVisible();
    await click(page, 'Previous page');
    await click(page, 'Edit lines');
    await click(page, 'Make 3D');
    await click(page, 'Done');
});
test('the direct link opens flat pages even when a clay sculpture exists, then reloads offline', async ({ page, context }) => {
    await page.goto(island);
    await expect(page.getByText('Ready offline', { exact: true })).toBeVisible();
    await click(page, 'Sketchbook');
    await click(page, 'Try a sketch');
    await click(page, 'Keep shape');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.goto(new URL('sketchbook.html', island).href);
    await expect(page.getByText('Page 1', { exact: true })).toBeVisible({ timeout: 2500 });
    await expect(page.getByText('Ready offline', { exact: true })).toBeVisible();
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText('Page 1', { exact: true })).toBeVisible();
    await click(page, 'Sculpt');
    await expect(page.getByRole('button', { name: 'Bring to life' })).toBeVisible();
});

test('optional Snap previews a square and a cube and remembers freehand offline', async ({ page, context }) => {
    await page.goto(new URL('sketchbook.html?version=7', island).href);
    await expect(page.getByText('Ready offline', { exact: true })).toBeVisible();
    await context.setOffline(true);
    const magnet = page.getByRole('button', { name: 'Snap', exact: true });
    await expect(magnet).toHaveAttribute('aria-pressed', 'false');
    await click(page, 'Snap');
    await expect(magnet).toHaveAttribute('aria-pressed', 'true');
    const { width, height } = page.viewportSize()!;
    const x = width / 2, y = height / 2, u = Math.min(width, height) / 4.3;
    await page.mouse.move(x - .5 * u, y - .5 * u);
    await page.mouse.down();
    for (const [a, b] of [[.52, -.49], [.5, .51], [-.5, .5], [-.5, -.5]]) {
        await page.mouse.move(x + a * u, y + b * u);
    }
    await expect(page.getByRole('status')).toContainText('Square');
    await page.mouse.up();
    await click(page, 'Make 3D');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - .54 * u);
    await expect(page.getByRole('status')).toContainText('Cube');
    await page.mouse.up();
    await shot(page, 'cube');
    await click(page, 'Snap');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await expect(magnet).toHaveAttribute('aria-pressed', 'false');
    await click(page, 'Snap');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await expect(magnet).toHaveAttribute('aria-pressed', 'true');
});

test('a stale open tab offers the installed update and keeps the same page', async ({ page, context }) => {
    const url = new URL('sketchbook.html', island).href;
    await page.route(url, async (route) => {
        const response = await route.fetch();
        const html = await response.text();
        const path = html.match(/src="(\/assets\/[^"]+\.js)"/)![1];
        await page.route(
            '**/assets/old.js',
            async (asset) => asset.fulfill({ response: await asset.fetch({ url: new URL(path, island).href }) })
        );
        await route.fulfill({ response, body: html.replace(path, '/assets/old.js') });
    }, { times: 1 });
    await page.goto(url);
    await expect(page.getByRole('button', { name: 'Open update' })).toBeVisible();
    await click(page, 'Snap');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await context.setOffline(true);
    await click(page, 'Open update');
    await expect(page.getByText('Ready offline', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Snap', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('erase one part, undo after reopening, and redo in both views', async ({ page, context }) => {
    await page.goto(new URL('sketchbook.html', island).href);
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const redo = page.getByRole('button', { name: 'Redo', exact: true });
    await expect(undo).toBeVisible({ timeout: 4000 });
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();
    await expect(page.getByText('Ready offline', { exact: true })).toBeVisible();
    await context.setOffline(true);
    const { width, height } = page.viewportSize()!;
    const x = width / 2, y = height / 2;
    await loop(page);
    await click(page, 'Eraser');
    await page.mouse.click(x, y);
    await expect(page.getByRole('button', { name: 'Make 3D' })).toHaveCount(0);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await click(page, 'Undo');
    await click(page, 'Redo');
    await click(page, 'Undo');
    await click(page, 'Make 3D');
    await expect(redo).toBeDisabled();
    await click(page, 'Eraser');
    await page.mouse.click(x, y);
    await expect(page.getByRole('button', { name: 'Edit lines' })).toHaveCount(0);
    await click(page, 'Undo');
    await expect(page.getByRole('button', { name: 'Edit lines' })).toBeVisible();
    await shot(page, 'tools');
    await click(page, 'Redo');
    await expect(page.getByRole('button', { name: 'Eraser' })).toBeDisabled();
});

test('page controls stay clear of Retry and Open update', async ({ page }) => {
    await page.goto(new URL('sketchbook.html', island).href);
    await expect(page.getByText('Ready offline', { exact: true })).toBeVisible();
    await loop(page);
    await click(page, 'New page');
    await loop(page);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    // Exercise the tallest possible header independently of storage and network faults.
    await page.evaluate(() => {
        const update = document.createElement('button');
        update.textContent = 'Open update';
        document.getElementById('offline')!.replaceChildren(update);
        document.getElementById('saved')!.textContent = 'Unsaved';
        document.getElementById('retry')!.hidden = false;
    });
    const status = await page.locator('#status').boundingBox();
    for (const name of ['Previous page', 'New page']) {
        const bounds = await page.getByRole('button', { name, exact: true }).boundingBox();
        expect(bounds!.y).toBeGreaterThan(status!.y + status!.height);
    }
    await page.getByRole('button', { name: 'Retry' }).click({ trial: true });
});
