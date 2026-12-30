import { expect, test, type Page } from '@playwright/test';
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer } from 'vite';
import type { Creature } from '../../../apps/fjordfall/creature/sketchbook.ts';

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

test('a browser without service workers never promises offline play', async ({ page }) => {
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
    const original = await draft(page);
    await stroke(page, [[0, -.24], [.2, -.33]]);
    await expect(page.getByRole('button', { name: 'Fullness' })).toBeVisible();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    const changed = await draft(page);
    expect(changed.raw[0].x).toBeGreaterThan(original.raw[0].x);
    expect(changed.raw).toHaveLength(original.raw.length);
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

test('first offline Sparkle preview can be dismissed or kept and bent independently', async ({ page, context }) => {
    await page.goto(studio);
    await expect(page.getByText('Ready offline')).toBeVisible();
    await context.setOffline(true);
    await stroke(page, pear);
    await stroke(page, [[.07, -.1], [.14, -.26], [.19, -.34]]);
    const sparkle = page.getByRole('button', { name: /Sparkle/ });
    await sparkle.click();
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
    await sparkle.click();
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    await expect(page.getByText('2 parts', { exact: true })).toBeVisible();
    const grip = page.getByRole('button', { name: 'Bend tip' });
    const pair = await grip.boundingBox();
    if (!pair) {
        throw new Error('No grip on reflected ear');
    }
    await grip.press('ArrowLeft');
    await expect.poll(async () => (await grip.boundingBox())?.x).toBeCloseTo(pair.x - 12, 0);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(async () => (await grip.boundingBox())?.x).toBeCloseTo(pair.x, 0);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('2 parts', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
    await sparkle.click();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Keep', exact: true })).toHaveCount(0);
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
});

test('help is available offline on first use and leaving the lesson keeps my marks', async ({ page, context }) => {
    await page.goto(studio);
    await expect(page.getByText('Ready offline')).toBeVisible();
    await context.setOffline(true);
    await page.reload();
    const help = page.getByRole('button', { name: 'Help me make' });
    await help.click();
    await page.getByRole('button', { name: 'Bunny' }).click();
    await stroke(page, pear);
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.getByRole('button', { name: 'Replay', exact: true }).click();
    await page.getByRole('button', { name: 'Skip', exact: true }).click();
    await page.getByRole('button', { name: 'Exit guide' }).click();
    await expect(page.getByRole('button', { name: 'Fullness' })).toBeVisible();
    await stroke(page, tail);
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await expect(help).toBeVisible();
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
});

test('grab the middle of a soft limb to reshape it without detaching the root', async ({ page }) => {
    await page.goto(studio);
    await stroke(page, pear);
    await stroke(page, [[.12, 0], [.38, 0]]);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const before = await draft(page);
    await stroke(page, [[.29, 0], [.29, .22]]);
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const moved = await draft(page);
    expect(moved.parts[0].points).not.toEqual(before.parts[0].points);
    expect(moved.parts[0].points[0]).toEqual(before.parts[0].points[0]);
    expect(before.parts[0].radius).toBeGreaterThan(.2);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    expect(await draft(page)).toEqual(before);
});

test('a toolbar action during a drag releases capture and cannot revive an undone body', async ({ page }) => {
    await page.goto(studio);
    await stroke(page, pear);
    const box = await page.getByLabel('Drawing canvas').boundingBox();
    if (!box) {
        throw new Error('No canvas');
    }
    const size = Math.min(box.width, box.height);
    const x = box.x + box.width / 2 + .12 * size;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + .2 * size, y);
    await page.getByRole('button', { name: 'Undo', exact: true }).evaluate((button) => {
        button.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true, pointerId: 92 }));
        if (!(button instanceof HTMLButtonElement)) {
            throw new Error('Missing Undo button');
        }
        button.click();
    });
    expect(await page.locator('#paper').evaluate((paper) => paper.hasPointerCapture(1))).toBe(false);
    await page.mouse.up();
    await expect(page.getByText('Draw a loop to start')).toBeVisible();
});

test('the direct index address reopens in airplane mode', async ({ page, context }) => {
    await page.goto(studio + 'index.html');
    await expect(page.getByText('Ready offline')).toBeVisible();
    await context.setOffline(true);
    await page.goto(studio + 'index.html?again');
    await expect(page.getByText('Draw a loop to start')).toBeVisible();
});

test('an interrupted build with mismatched HTML cannot report ready', async ({ page }) => {
    const entry = join(directory, 'index.html');
    const original = await readFile(entry);
    try {
        await appendFile(entry, '<!-- different revision -->');
        await page.goto(studio);
        await expect(page.getByText('Online only')).toBeVisible({ timeout: 18000 });
        await expect(page.getByText('Ready offline')).toHaveCount(0);
    }
    finally {
        await writeFile(entry, original);
    }
});

async function touchStroke(page: Page, path: readonly number[][]) {
    const box = await page.getByLabel('Drawing canvas').boundingBox();
    if (!box) {
        throw new Error('Missing canvas');
    }
    const size = Math.min(box.width, box.height);
    const session = await page.context().newCDPSession(page);
    for (const [i, [x, y]] of path.entries()) {
        await session.send('Input.dispatchTouchEvent', {
            type: i ? 'touchMove' : 'touchStart',
            touchPoints: [{ x: box.x + box.width / 2 + x * size, y: box.y + box.height / 2 + y * size }]
        });
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
}

async function silhouette(page: Page) {
    const png = await page.locator('canvas').screenshot({ style: '#cheer, #hint {visibility:hidden !important}' });
    return page.evaluate(async (bytes) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + bytes;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, image.width, image.height);
        let blue = 0;
        const rows: number[] = [];
        for (let y = 0; y < image.height; y++) {
            let width = 0;
            for (let x = 0; x < image.width; x++) {
                const i = 4 * (y * image.width + x);
                if (data[i] - data[i + 1] > 50) {
                    width++;
                }
                if (data[i + 2] - data[i] > 65) {
                    blue++;
                }
            }
            rows.push(width);
        }
        return { rows, blue };
    }, png.toString('base64'));
}
async function draft(page: Page) {
    return page.evaluate(() =>
        new Promise<Creature>((resolve, reject) => {
            const open = indexedDB.open('fjordfall-creature-studio');
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
                const db = open.result;
                const query = db.transaction('entries').objectStore('entries').getAll();
                query.onerror = () => reject(query.error);
                query.onsuccess = () => {
                    const record = query.result[0].value.value;
                    resolve(record.pages[record.cursor].drawing);
                };
                db.close();
            };
        })
    );
}

test('a coloured rear stroke and changed fullness survive offline restart', async ({ page, context, browserName, hasTouch }) => {
    // Compare both resting silhouettes, independent of the brief squash after a fresh stroke.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const draw = hasTouch && browserName === 'chromium' ? touchStroke : stroke;
    await page.goto(studio);
    await expect(page.getByText('Ready offline')).toBeVisible();
    await context.setOffline(true);
    await draw(page, pear);
    await page.getByRole('button', { name: 'Fullness' }).press('ArrowUp');
    await expect(page.getByText('Fullness 110%')).toBeVisible();
    const turn = [[-.39, .12], [-.39 + Math.PI / 18, .12]];
    await draw(page, turn);
    await page.getByRole('button', { name: 'Ocean' }).click();
    await draw(page, [[.12, .02], [.22, -.01], [.32, .04]]);
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const drawing = await draft(page);
    expect(drawing.parts[0].colour).toBe('#3786cf');
    expect(drawing.parts[0].points[0].z).toBeLessThan(0);
    expect(drawing.fullness).toBe(1.1);
    expect(drawing.raw.length).toBeGreaterThan(6);
    const rear = await silhouette(page);
    expect(rear.blue).toBeGreaterThan(10);
    expect(Math.max(...rear.rows)).toBeGreaterThan(55);
    await page.reload();
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
    await draw(page, turn);
    await stroke(page, [[.26, .01]]);
    await expect(page.getByRole('button', { name: 'Bend tip' })).toBeVisible();
    expect(await draft(page)).toEqual(drawing);
    // Antialiasing can move an edge pixel across the colour threshold after WebGL restarts.
    const reopened = await silhouette(page);
    expect(reopened.rows).toHaveLength(rear.rows.length);
    const changed = reopened.rows.reduce((sum, width, y) => sum + Math.abs(width - rear.rows[y]), 0);
    expect(changed).toBeLessThanOrEqual(4);
    expect(Math.abs(reopened.blue - rear.blue)).toBeLessThanOrEqual(4);
});

test('arrow keys cannot leave a hidden edit underneath a grip drag', async ({ page }) => {
    await page.goto(studio);
    await stroke(page, pear);
    const grip = page.getByRole('button', { name: 'Fullness' });
    await grip.focus();
    const box = await grip.boundingBox();
    if (!box) {
        throw new Error('Missing fullness grip');
    }
    await page.mouse.move(box.x + 22, box.y + 22);
    await page.mouse.down();
    await page.mouse.move(box.x + 22, box.y - 20);
    await page.keyboard.press('ArrowDown');
    await page.mouse.up();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('0 parts', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('Draw a loop to start')).toBeVisible({ timeout: 2000 });
});

test('a far landscape sketch remains visible and editable on portrait paper', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 390 });
    await page.goto(studio);
    await stroke(page, [[1, -.18], [1.25, -.18], [1.25, .13], [1, .13]]);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const line = page.locator('#trace');
    await expect(line).toBeInViewport({ ratio: .99, timeout: 3000 });
    const box = await line.boundingBox();
    if (!box) {
        throw new Error('Missing outline');
    }
    await page.mouse.move(box.x, box.y + box.height);
    await page.mouse.down();
    await page.mouse.move(box.x, box.y, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByRole('button', { name: 'Fullness' })).toBeVisible();
});

test('a stroke crossing the belly retains its original drawing plane', async ({ page }) => {
    await page.goto(studio);
    await stroke(page, pear);
    await stroke(page, [[-.18, .04], [0, .04], [.32, .04]]);
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const [line] = (await draft(page)).parts;
    for (const point of line.points) {
        expect(point.z).toBeCloseTo(line.points[0].z, 5);
    }
});

test('new paper can clear a crossing or a body and undo brings it back', async ({ page }) => {
    await page.goto(studio);
    const fresh = page.getByRole('button', { name: 'New paper' });
    await stroke(page, [[-.15, -.15], [.15, .15], [-.15, .15], [.15, -.15], [-.15, -.15]]);
    await expect(fresh).toBeVisible({ timeout: 2000 });
    await fresh.click();
    await expect(page.getByText('Draw a loop to start')).toBeVisible();
    await stroke(page, pear);
    await fresh.click();
    await expect(page.getByText('Draw a loop to start')).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Fullness' })).toBeVisible();
});

test('tap the paper to see the whole face without changing the drawing', async ({ page }) => {
    await page.goto(studio);
    await stroke(page, pear);
    await stroke(page, [[.12, .02], [.18, .07], [.23, .01]]);
    const grip = page.getByRole('button', { name: 'Bend tip' });
    await expect(grip).toBeVisible();
    await stroke(page, [[-.39, .11]]);
    await expect(grip).toBeHidden({ timeout: 2000 });
    await expect(page.getByRole('button', { name: /Sparkle/ })).toBeHidden();
    await stroke(page, [[.18, .07]]);
    await expect(grip).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('0 parts', { exact: true })).toBeVisible();
});

test('wake a sculpted creature offline and undo both eyes together', async ({ page, context }) => {
    await page.goto(studio);
    await expect(page.getByText('Ready offline')).toBeVisible();
    await context.setOffline(true);
    const wake = page.getByRole('button', { name: 'Wake up' });
    await expect(wake).toBeHidden();
    await stroke(page, pear);
    await stroke(page, tail);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const original = await draft(page);
    await wake.click({ timeout: 3000 });
    const hop = page.getByRole('button', { name: 'Hop!' });
    await expect(hop).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bend tip' })).toBeHidden();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const friend = await draft(page);
    expect(friend.parts).toHaveLength(3);
    expect(friend.parts[0]).toEqual(original.parts[0]);
    await page.reload();
    await expect(hop).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(wake).toBeVisible();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    expect(await draft(page)).toEqual(original);
});

async function locateRightEye(page: Page) {
    const image = await page.locator('canvas').screenshot({
        style: '#cheer, #life, #hint { visibility: hidden !important }'
    });
    return page.evaluate(async (bytes) => {
        const picture = new Image();
        picture.src = 'data:image/png;base64,' + bytes;
        await picture.decode();
        const canvas = document.createElement('canvas');
        canvas.width = picture.width;
        canvas.height = picture.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(picture, 0, 0);
        const { width, height } = canvas;
        const { data } = context.getImageData(0, 0, width, height);
        let sumX = 0;
        let sumY = 0;
        let dark = 0;
        for (let y = 0; y < height; y++) {
            for (let x = Math.ceil(width / 2); x < width; x++) {
                const i = 4 * (y * width + x);
                if (data[i] < 65 && data[i + 1] < 60 && data[i + 2] > data[i] + 8) {
                    sumX += x;
                    sumY += y;
                    dark++;
                }
            }
        }
        if (!dark) {
            throw new Error('Missing visible right eye');
        }
        const size = Math.min(width, height);
        return [(sumX / dark - width / 2) / size, (sumY / dark - height / 2) / size];
    }, image.toString('base64'));
}

async function pausePlay(page: Page) {
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
}

test('a hop moves the animal without changing the drawing or creating an undo step', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(studio);
    await stroke(page, pear);
    await page.getByRole('button', { name: 'Wake up' }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const original = await draft(page);
    const hop = page.getByRole('button', { name: 'Hop!' });

    await expect(page.getByText('Boing!', { exact: true })).toBeHidden();
    await pausePlay(page);
    const rest = await locateRightEye(page);
    await hop.click();
    await page.clock.runFor(350);
    await expect(page.getByText('Boing!', { exact: true })).toBeVisible();
    const lifted = await locateRightEye(page);
    expect(lifted[1]).toBeLessThan(rest[1] - .04);
    await stroke(page, [lifted]);
    await page.clock.runFor(850);
    await expect(page.getByText('Boing!', { exact: true })).toBeVisible();
    await page.clock.runFor(400);
    await expect(page.getByText('Boing!', { exact: true })).toBeHidden();
    await page.clock.resume();
    expect(await draft(page)).toEqual(original);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Wake up' })).toBeVisible();
});

test('tap a shiny eye for a stationary response with reduced motion', async ({ page, browserName, hasTouch }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const draw = hasTouch && browserName === 'chromium' ? touchStroke : stroke;
    await page.goto(studio);
    await expect(page.getByLabel('Drawing canvas')).toBeVisible();
    await draw(page, pear);
    await page.getByRole('button', { name: 'Wake up' }).click();
    const cheer = page.getByText('Boing!', { exact: true });
    await expect(page.locator('.wake-glint')).toHaveCount(0);
    await expect(cheer).toBeHidden();
    const before = await draft(page);
    await pausePlay(page);
    const rest = await locateRightEye(page);
    await draw(page, [rest]);
    await page.clock.runFor(350);
    await expect(cheer).toBeVisible();
    expect(await locateRightEye(page)).toEqual(rest);
    await page.clock.resume();
    expect(await draft(page)).toEqual(before);
});

for (const timing of ['before', 'after']) {
    test('tall ears drawn ' + timing + ' waking clear the hint at the top of a landscape hop', async ({ page }) => {
        await page.setViewportSize({ width: 844, height: 390 });
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.goto(studio);
        await stroke(page, pear);
        if (timing === 'after') {
            await page.getByRole('button', { name: 'Wake up' }).click();
            await expect(page.getByText('Boing!', { exact: true })).toBeHidden();
        }
        await stroke(page, [[.06, -.13], [.08, -.3], [.1, -.45]]);
        await pausePlay(page);
        await page.getByRole('button', { name: timing === 'after' ? 'Hop!' : 'Wake up' }).click();
        await page.clock.runFor(350);
        const hint = await page.locator('#hint').boundingBox();
        const canvas = await page.locator('canvas').boundingBox();
        if (!hint || !canvas) {
            throw new Error('Missing studio layout');
        }
        const { rows } = await silhouette(page);
        const first = rows.findIndex((width) => width > 3);
        expect(first / rows.length * canvas.height).toBeGreaterThan(hint.y + hint.height - canvas.y);
        await page.clock.resume();
    });
}

test('a small gap puffs up offline and keeps my open pencil line', async ({ page, context }) => {
    await page.goto(studio);
    await expect(page.getByText('Ready offline')).toBeVisible();
    await context.setOffline(true);
    await stroke(page, [...pear.slice(0, -1), [-.065, -.235]]);
    await expect(page.getByRole('button', { name: 'Wake up' })).toBeVisible({ timeout: 3500 });
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const body = await draft(page);
    expect(body.raw[0].x - body.raw.at(-1)!.x).toBeGreaterThan(.35);
    expect(body.outline.length).toBeGreaterThan(10);
});

async function holdClay(page: Page, x: number, hint: string) {
    const box = await page.getByLabel('Drawing canvas').boundingBox();
    if (!box) {
        throw new Error('Missing drawing area');
    }
    const size = Math.min(box.width, box.height);
    const at = box.x + box.width / 2 + x * size;
    const y = box.y + box.height / 2;
    await page.mouse.move(at, y);
    await page.mouse.down();
    await expect(page.getByText(hint, { exact: true })).toBeVisible({ timeout: 3000 });
    await page.mouse.move(at + size * .12, y, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
}

test('hold the belly to pull clay with its markings and undo in one step', async ({ page, context }) => {
    await page.goto(studio);
    await expect(page.getByText('Ready offline')).toBeVisible();
    await context.setOffline(true);
    await stroke(page, pear);
    await stroke(page, [[-.13, 0], [-.36, .04]]);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const before = await draft(page);
    await holdClay(page, .07, '↑ Pull out · ↓ Push in');
    const pulled = await draft(page);
    expect(pulled.raw).toEqual(before.raw);
    expect(pulled.parts).toHaveLength(1);
    expect(Math.max(...pulled.outline.map((p) => p.x))).toBeGreaterThan(
        Math.max(...before.outline.map((p) => p.x)) + .18
    );
    await page.reload();
    await expect(page.getByRole('button', { name: 'Wake up' })).toBeVisible();
    expect(await draft(page)).toEqual(pulled);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    expect(await draft(page)).toEqual(before);
});

test('starting just beside the rim catches the clay while empty space still turns', async ({ page }) => {
    await page.goto(studio);
    await stroke(page, pear);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const before = await draft(page);
    const box = await page.locator('canvas').boundingBox();
    if (!box) {
        throw new Error('Missing canvas');
    }
    const size = Math.min(box.width, box.height);
    const edge = before.outline.reduce((right, p) => p.x > right.x ? p : right);
    const x = edge.x / 6 + 4 / size;
    const y = -edge.y / 6;
    await stroke(page, [[x, y], [.37, y]]);
    await expect(page.getByText('1 part', { exact: true })).toBeVisible({ timeout: 3000 });
    await stroke(page, [[-.4, -.1], [-.34, .06]]);
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const [arm] = (await draft(page)).parts;
    expect(arm.points[0].x).toBeLessThanOrEqual(edge.x);
    expect(arm.points.at(-1)!.x).toBeCloseTo(.37 * 6, 1);
});

test('cancelling a held clay pull leaves no mark or history entry', async ({ page, hasTouch, browserName }) => {
    await page.goto(studio);
    await stroke(page, pear);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const original = await draft(page);
    const box = await page.getByLabel('Drawing canvas').boundingBox();
    if (!box) {
        throw new Error('Missing canvas');
    }
    const session = hasTouch && browserName === 'chromium' ? await page.context().newCDPSession(page) : undefined;
    const size = Math.min(box.width, box.height);
    const x = box.x + box.width / 2 - .15 * size;
    const y = box.y + box.height / 2;
    if (session) {
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    }
    else {
        await page.mouse.move(x, y);
        await page.mouse.down();
    }
    await expect(page.getByText('↑ Pull out · ↓ Push in')).toBeVisible();
    if (session) {
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 45, y }] });
        await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        await session.detach();
    }
    else {
        await page.mouse.move(x - 45, y);
        await page.keyboard.press('Escape');
        await page.mouse.up();
    }
    await expect(page.getByText('↑ Pull out · ↓ Push in')).toBeHidden();
    expect(await draft(page)).toEqual(original);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('Draw a loop to start')).toBeVisible();
});

test('hold a leg to thicken just one spot without bending or moving it', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(studio);
    await expect(page.getByText('Ready offline')).toBeVisible();
    await context.setOffline(true);
    await stroke(page, pear);
    await stroke(page, [[.11, 0], [.28, 0], [.41, 0]]);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const [before] = (await draft(page)).parts;
    const initial = await silhouette(page);
    await holdClay(page, .26, '← Thinner · Thicker →');
    const [after] = (await draft(page)).parts;
    const wider = await silhouette(page);
    expect(wider.rows.reduce((a, b) => a + b, 0)).toBeGreaterThan(initial.rows.reduce((a, b) => a + b, 0) + 15);
    expect(after.points).toEqual(before.points);
    expect(after.widths![4]).toBeGreaterThan(before.radius + .07);
    expect(after.widths![0]).toBeLessThan(after.widths![4]);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Bend tip' })).toBeVisible();
    expect((await draft(page)).parts[0]).toEqual(after);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    expect((await draft(page)).parts[0]).toEqual(before);
});

test('Shift Enter shapes clay with the keyboard while ordinary Enter still draws', async ({ page }) => {
    await page.goto(studio);
    await stroke(page, pear);
    const canvas = page.getByLabel('Drawing canvas');
    await canvas.focus();
    await canvas.press('ArrowRight');
    await canvas.press('ArrowRight');
    await canvas.press('Shift+Enter');
    await expect(page.getByText('↑ Pull out · ↓ Push in')).toBeVisible({ timeout: 3000 });
    await canvas.press('ArrowRight');
    await canvas.press('Enter');
    await expect(page.getByText('0 parts', { exact: true })).toBeVisible();
    await canvas.press('Enter');
    await canvas.press('ArrowRight');
    await canvas.press('Enter');
    await expect(page.getByText('1 part', { exact: true })).toBeVisible();
});

test('returning a held rim pull to the finger origin leaves the clay unchanged', async ({ page }) => {
    await page.goto(studio);
    await stroke(page, pear);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const before = await draft(page);
    const box = await page.getByLabel('Drawing canvas').boundingBox();
    if (!box) {
        throw new Error('Missing drawing area');
    }
    const unit = Math.min(box.width, box.height) / 6;
    const edge = before.outline.reduce((right, p) => p.x > right.x ? p : right);
    const x = box.x + box.width / 2 + edge.x * unit + 4;
    const y = box.y + box.height / 2 - edge.y * unit;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(page.getByText('↑ Pull out · ↓ Push in')).toBeVisible();
    await page.mouse.move(x + 32, y);
    await page.mouse.move(x, y);
    await page.mouse.up();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    expect((await draft(page)).outline).toEqual(before.outline);
});

test('pull a snout in depth, dent it offline and wake the saved sculpture', async ({ page, context }) => {
    await page.goto(studio);
    await expect(page.getByText('Ready offline')).toBeVisible();
    await context.setOffline(true);
    await stroke(page, pear);
    const box = await page.getByLabel('Drawing canvas').boundingBox();
    if (!box) {
        throw new Error('Missing drawing area');
    }
    const size = Math.min(box.width, box.height);
    const x = box.x + box.width / 2 + .065 * size;
    const y = box.y + box.height / 2 + .055 * size;
    async function pressAndSlide(delta: number) {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await expect(page.getByText('↑ Pull out · ↓ Push in')).toBeVisible({ timeout: 3000 });
        await page.mouse.move(x, y + size * delta, { steps: 4 });
        await expect(page.getByLabel('Side view')).toBeVisible({ timeout: 3000 });
        await page.mouse.up();
        await expect(page.getByText('Saved', { exact: true })).toBeVisible();
        return draft(page);
    }
    const raised = await pressAndSlide(-.15);
    const snout = raised.strokes![0];
    expect(snout.to.z).toBeGreaterThan(snout.from.z + .3);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Wake up' })).toBeVisible();
    const dented = await pressAndSlide(.1);
    expect(dented.strokes![1].cut).toBe(true);
    expect(dented.strokes![1].from.z).toBeGreaterThan(snout.from.z + .3);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    expect(await draft(page)).toEqual(raised);
    await page.getByRole('button', { name: 'Wake up' }).click();
    await expect(page.getByRole('button', { name: 'Hop!' })).toBeVisible();
});

test('the first wake lights up once and leaves the clay editable', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(studio);
    await stroke(page, pear);
    await pausePlay(page);
    await page.getByRole('button', { name: 'Wake up' }).click();
    await page.clock.runFor(350);
    const sparks = page.locator('.wake-glint');
    await expect(sparks.first()).toBeVisible({ timeout: 2000 });
    await page.clock.runFor(850);
    await expect(sparks).toHaveCount(0);
    await page.getByRole('button', { name: 'Hop!' }).click();
    await page.clock.runFor(350);
    await expect(sparks).toHaveCount(0);
    await page.clock.runFor(850);
    // Start on the bare belly, clear of the eye that replays the hop.
    await stroke(page, [[.04, .15], [.2, .28], [.31, .26]]);
    await page.clock.resume();
    await expect(page.getByText('3 parts', { exact: true })).toBeVisible();
});

test('holding the centre handle reaches clay and turning lets me sculpt the back', async ({ page, hasTouch, browserName }) => {
    await page.goto(studio);
    await stroke(page, pear);
    const grip = page.getByRole('button', { name: 'Fullness' });
    const box = await grip.boundingBox();
    if (!box) {
        throw new Error('Missing handle');
    }
    const session = hasTouch && browserName === 'chromium' ? await page.context().newCDPSession(page) : undefined;
    async function raise() {
        const x = box!.x + box!.width / 2;
        const y = box!.y + box!.height / 2;
        if (session) {
            await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        }
        else {
            await page.mouse.move(x, y);
            await page.mouse.down();
        }
        await expect(page.getByText('↑ Pull out · ↓ Push in')).toBeVisible({ timeout: 3000 });
        if (session) {
            await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 44 }] });
            await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        }
        else {
            await page.mouse.move(x, y - 44);
            await page.mouse.up();
        }
        await expect(page.getByText('Saved', { exact: true })).toBeVisible();
        return draft(page);
    }
    const first = await raise();
    expect(first.fullness).toBe(1);
    expect(first.strokes![0].to.z).toBeGreaterThan(first.strokes![0].from.z);
    await stroke(page, [[-.39, .12], [-.39 + Math.PI / 18, .12]]);
    const both = await raise();
    expect(both.strokes![1].to.z).toBeLessThan(both.strokes![1].from.z);
});
