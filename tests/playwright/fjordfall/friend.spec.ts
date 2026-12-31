import { expect, test, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer } from 'vite';

let server: PreviewServer;
let directory: string;
let island: string;
test.beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'friend-'));
    const configFile = resolve(import.meta.dirname, '../../../apps/fjordfall/friend/vite.config.ts');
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
    await expect(page.getByRole('heading', { name: 'My First Friend' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Fjordfall' }).getByText('Ready offline', { exact: true }))
        .toBeVisible();
    await context.setOffline(true);
    await page.reload();
    const world = page.getByLabel('Island playground');
    await expect(world).toBeVisible();
    await world.focus();
    await world.press('ArrowRight');
    await expect(page.getByRole('button', { name: 'Draw a friend' })).toBeInViewport();
    await page.getByRole('button', { name: 'Draw a friend' }).click();
    await expect(page.getByText('Draw a loop to start')).toBeVisible();
    await page.getByRole('button', { name: 'Back to island' }).click();
    await expect(world).toBeVisible();
});

async function draw(page: Page, points: number[][]) {
    const box = await page.getByLabel('Drawing canvas').boundingBox();
    if (!box) {
        throw new Error('Missing clay canvas');
    }
    const size = Math.min(box.width, box.height);
    for (const [index, [x, y]] of points.entries()) {
        await page.mouse.move(box.x + box.width / 2 + x * size, box.y + box.height / 2 + y * size, {
            steps: index ? 3 : 1
        });
        if (!index) {
            await page.mouse.down();
        }
    }
    await page.mouse.up();
}

test('a handmade friend comes along, grows legs and returns offline', async ({ page, context }) => {
    await page.goto(island);
    await expect(page.getByRole('region', { name: 'Fjordfall' }).getByText('Ready offline', { exact: true }))
        .toBeVisible();
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Draw a friend' }).click();
    await draw(page, [[0, -.23], [.19, -.15], [.21, .12], [.05, .21], [-.2, .14], [-.21, -.15], [0, -.23]]);
    await page.getByRole('button', { name: 'Wake up' }).click();
    await expect(page.getByRole('button', { name: 'Shape friend' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Play fetch' })).toBeVisible();
    const world = page.getByLabel('Island playground');
    await expect(world).toHaveAttribute('data-gait', 'bounce');
    await page.getByRole('button', { name: 'Play fetch' }).click();
    await expect(page.getByText('Catch!', { exact: true })).toBeVisible();
    await expect(page.getByText('Best friends!', { exact: true })).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Shape friend' }).click();
    await draw(page, [[-.1, .11], [-.12, .23], [-.16, .33]]);
    await expect(page.getByText('3 parts', { exact: true })).toBeVisible();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back to island' }).click();
    await expect(world).toHaveAttribute('data-gait', 'waddle');
    await page.reload();
    await expect(world).toHaveAttribute('data-gait', 'waddle');
    await page.getByRole('button', { name: 'Shape friend' }).click();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('2 parts', { exact: true })).toBeVisible();
});

test('the sparkle on the clay opens the paper by touch or click with reduced motion', async ({ page }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(island);
    const star = page.locator('#reaction');
    await expect(star).toBeInViewport();
    const box = await star.boundingBox();
    if (!box) {
        throw new Error('Missing sparkle');
    }
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (testInfo.project.use.hasTouch) {
        await page.touchscreen.tap(x, y);
    }
    else {
        await page.mouse.click(x, y);
    }
    await expect(page.getByText('Draw a loop to start')).toBeVisible();
});

test('a stalled offline installation still allows drawing and reports online only', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'serviceWorker', { value: { register: () => new Promise(() => {}) } });
    });
    await page.goto(island);
    const region = page.getByRole('region', { name: 'Fjordfall' });
    await expect(region.getByText('Online only', { exact: true })).toBeVisible({ timeout: 14000 });
    await page.getByRole('button', { name: 'Draw a friend' }).click();
    await expect(page.getByText('Draw a loop to start')).toBeVisible();
});

test('a generous gap still puffs up, with a continuous island and a butterfly to meet', async ({ page }) => {
    await page.goto(island);
    await page.getByRole('button', { name: 'Draw a friend' }).click();
    await draw(page, [[0, -.22], [.18, -.14], [.2, .09], [.05, .22], [-.21, .12], [-.21, -.13], [-.115, -.19]]);
    await expect(page.getByRole('button', { name: 'Wake up' })).toBeVisible();
    await expect(page.locator('#shore')).toBeVisible();
    await page.getByRole('button', { name: 'Wake up' }).click();
    const butterfly = page.getByRole('button', { name: 'Meet the butterfly' });
    await expect(butterfly).toBeInViewport();
    await butterfly.click();
    await expect(page.getByText('A new friend!', { exact: true })).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Shape friend' }).click();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Wake up' })).toBeVisible();
});
