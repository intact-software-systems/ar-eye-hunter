import { expect, test, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer } from 'vite';

let server: PreviewServer;
let directory: string;
let studio: string;
test.beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'creature-test-'));
    const configFile = resolve(import.meta.dirname, '../../../apps/fjordfall/creature/vite.config.ts');
    const config = { configFile, build: { outDir: directory }, logLevel: 'error' as const };
    await build(config);
    server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } });
    studio = server.resolvedUrls!.local[0];
});
test.afterAll(async () => {
    if (server) {
        await server.close();
    }
    if (directory) {
        await rm(directory, { recursive: true, force: true });
    }
});

async function stroke(page: Page, path: readonly number[][]) {
    await expect(page.getByLabel('Drawing canvas')).toBeVisible();
    const box = await page.getByLabel('Drawing canvas').boundingBox();
    if (!box) {
        throw new Error('Missing canvas');
    }
    const size = Math.min(box.width, box.height);
    for (const [i, [x, y]] of path.entries()) {
        await page.mouse.move(box.x + box.width / 2 + x * size, box.y + box.height / 2 + y * size, {
            steps: i ? 4 : 1
        });
        if (!i) {
            await page.mouse.down();
        }
    }
    await page.mouse.up();
}

const pear = [[0, -.24], [.14, -.15], [.22, .08], [.16, .2], [0, .24], [-.21, .18], [-.22, 0], [-.11, -.19], [0, -.24]];
const tail = [[.12, .04], [.28, .03], [.35, -.09], [.4, -.08], [.4, .02], [.36, .01]];

test('draw, bend, turn and reopen the same creature without a network', async ({ page, context }) => {
    await page.goto(studio);
    await expect(page.getByText('Ready offline')).toBeVisible();
    await context.setOffline(true);
    await stroke(page, pear);
    await expect(page.getByRole('button', { name: 'Fullness' })).toBeVisible();
    await stroke(page, tail);
    const grip = page.getByRole('button', { name: 'Bend tip' });
    await expect(grip).toBeVisible();
    const before = await grip.boundingBox();
    if (!before) {
        throw new Error('Missing tip');
    }
    await page.mouse.move(before.x + 22, before.y + 22);
    await page.mouse.down();
    await page.mouse.move(before.x + 22, before.y + 55, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await grip.boundingBox())?.y).toBeGreaterThan(before.y + 20);
    await stroke(page, [[-.44, .04], [-.3, .05]]);
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.close();
    const reopened = await context.newPage();
    await reopened.goto(studio);
    await expect(reopened.getByText('1 part', { exact: true })).toBeVisible();
    await reopened.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(async () => (await reopened.getByRole('button', { name: 'Bend tip' }).boundingBox())?.y)
        .toBeCloseTo(before.y, 0);
    await reopened.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(async () => (await reopened.getByRole('button', { name: 'Bend tip' }).boundingBox())?.y)
        .toBeGreaterThan(before.y + 20);
});

test('an interrupted installation never promises offline play', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'serviceWorker', { value: undefined });
    });
    await page.goto(studio);
    await expect(page.getByText('Online only')).toBeVisible();
    await expect(page.getByText('Ready offline')).toHaveCount(0);
});

test('cancel a pull without changing shape or adding an undo step', async ({ page }) => {
    await page.goto(studio);
    await stroke(page, pear);
    const grip = page.getByRole('button', { name: 'Fullness' });
    const start = await grip.boundingBox();
    if (!start) {
        throw new Error('Missing grip');
    }
    await page.mouse.move(start.x + 22, start.y + 22);
    await page.mouse.down();
    await page.mouse.move(start.x + 22, start.y - 45, { steps: 4 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('Draw a loop to start')).toBeVisible();
});

test('tap selects, a dot is deliberate, and the source survives editing an original copy', async ({ page }) => {
    await page.goto(studio);
    await expect(page.getByLabel('Drawing canvas')).toBeVisible();
    await stroke(page, pear);
    await stroke(page, [[-.1, 0]]);
    await page.getByRole('button', { name: 'Add dot' }).click();
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Show original' }).click();
    await page.getByRole('button', { name: 'Use original' }).click();
    await stroke(page, [[0, -.24], [.2, -.33]]);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: 'Restore finish' }).click();
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
});

test('unavailable storage gives an explicit recovery action', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(window, 'indexedDB', {
            get: () => {
                throw new Error('Storage blocked');
            }
        });
    });
    await page.goto(studio);
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(page.getByText('Saved', { exact: true })).toHaveCount(0);
});

test('keyboard alone can inflate and turn a body and undo a pull', async ({ page }) => {
    await page.goto(studio);
    const canvas = page.getByLabel('Drawing canvas');
    await expect(canvas).toBeVisible();
    await canvas.focus();
    await page.keyboard.press('Space');
    for (const direction of ['Right', 'Down', 'Left', 'Up']) {
        for (let count = 0; count < 6; count++) {
            await page.keyboard.press('Arrow' + direction);
        }
    }
    await page.keyboard.press('Space');
    const grip = page.getByRole('button', { name: 'Fullness' });
    await grip.press('ArrowUp');
    await expect(page.getByText('Fullness 110%')).toBeVisible();
    await page.getByRole('button', { name: 'Turn', exact: true }).press('Enter');
    await canvas.press('ArrowRight');
    await page.getByRole('button', { name: 'Front', exact: true }).press('Enter');
    await page.getByRole('button', { name: 'Undo', exact: true }).press('Enter');
    await expect(grip).toBeVisible();
});

test('a failed write leaves a retryable edit and the previous saved record', async ({ page }) => {
    await page.goto(studio);
    await stroke(page, pear);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function () {
            IDBObjectStore.prototype.put = put;
            throw new DOMException('Full', 'QuotaExceededError');
        };
    });
    await stroke(page, tail);
    await expect(page.getByText('Unsaved', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
});

test('show thickness while pulling from the front and leave no edit on returning to the start', async ({ page }) => {
    await page.goto(studio);
    await stroke(page, pear);
    const grip = page.getByRole('button', { name: 'Fullness' });
    const before = await grip.boundingBox();
    if (!before) {
        throw new Error('No fullness grip');
    }
    await page.mouse.move(before.x + 22, before.y + 22);
    await page.mouse.down();
    await page.mouse.move(before.x + 22, before.y - 28, { steps: 4 });
    await expect(page.getByLabel('Side view')).toBeVisible();
    await page.mouse.move(before.x + 22, before.y + 22);
    await page.mouse.up();
    await expect(page.getByLabel('Side view')).toBeHidden();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('Draw a loop to start')).toBeVisible();
});
