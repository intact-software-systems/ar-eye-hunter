import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';
import { readFile } from 'node:fs/promises';

import type { FjordWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

export function button(page: Page, name: string) {
    const label = name === 'Help'
        ? 'Guide'
        : name === 'Create'
        ? 'Create 3D'
        : name === 'Enter world'
        ? 'Play · Enter world'
        : name;
    const control = page.getByRole('button', { name: label, exact: true });
    if (name === 'Enter world' || name === 'Resume play') {
        const arrival = name === 'Enter world' ? 'Play with it' : 'Resume exploring';
        const entry = control.or(page.getByRole('button', { name: arrival, exact: true }));
        return name === 'Enter world'
            ? entry.or(page.getByRole('button', { name: 'Explore world', exact: true }))
            : entry;
    }
    if (name === 'Start drawing' || name === 'Draw new' || name === 'Choose world') {
        const label = name === 'Choose world' ? 'Play Choose world or adventure' : 'Create ' + name;
        return control.or(page.getByRole('button', { name: label, exact: true }));
    }
    if (name === 'Place in world') {
        return control.or(page.getByRole('button', { name: 'Bring into my world', exact: true }));
    }
    if (name === 'Place') {
        return control.or(page.locator('.placement-actions').getByRole('button', { name: /^(Place|Move) here$/ }));
    }
    if (
        ['Take flight', 'Start driving', 'Start walking', 'Start crawling', 'Visit building', 'Set sail'].includes(name)
    ) {
        return control.or(page.getByRole('button', { name: 'Keep here · ' + name, exact: true }));
    }
    return control;
}

export async function drawInQuickWorld(page: Page, landscape: string) {
    await button(page, landscape).click();
    await button(page, 'Edit world').click();
    await page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true }).click();
}

export async function picture(page: Page, name: string) {
    await page.screenshot({ path: test.info().outputPath(name + '.png') });
}

export async function waitForProjectionBitmap(surface: Locator) {
    // Changing tools can hide the swatches before the canvas bitmap catches up with the new layout.
    await expect.poll(() =>
        surface.evaluate((node: HTMLCanvasElement) => {
            const scale = Math.min(devicePixelRatio, 2);
            return node.width === Math.round(node.clientWidth * scale) &&
                node.height === Math.round(node.clientHeight * scale);
        })
    ).toBe(true);
}

export async function advanceFrames(page: Page, count: number) {
    // Keep each frame within the fixed-step clock's catch-up limit.
    for (let frame = 0; frame < count; frame++) {
        await page.clock.fastForward(75);
    }
}

export async function place(page: Page) {
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await expect(page.getByText('Place Creation 1')).toBeVisible();
    await button(page, 'Place').click();
    await button(page, 'Edit tools').click();
    await expect(button(page, 'Drive')).toBeAttached();
}
export async function worldFile(page: Page) {
    await button(page, 'Worlds').click();
    const download = page.waitForEvent('download');
    await button(page, 'Export').click();
    const file = await (await download).path();
    const world: FjordWorld = JSON.parse(await readFile(file, 'utf8'));
    return { file, world };
}

export function loseGraphicsContext(node: HTMLCanvasElement) {
    const extension = node.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
    document.addEventListener('recover', () => extension.restoreContext(), { once: true });
    extension.loseContext();
}

export async function hasDrawingAndWater({ bytes, drawing, minimumWater = .2 }: {
    readonly bytes: string;
    readonly drawing: 'boot' | 'trout' | 'whole trout';
    readonly minimumWater?: number;
}) {
    const image = new Image();
    image.src = 'data:image/png;base64,' + bytes;
    await image.decode();
    const canvas = document.createElement('canvas');
    const w = canvas.width = image.width;
    const h = canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, w, h).data;
    let orange = 0;
    let gold = 0;
    let red = 0;
    let turquoise = 0;
    for (let i = 0; i < pixels.length; i += 4) {
        const r = pixels[i];
        const g = pixels[i + 1];
        const b = pixels[i + 2];
        if (r > 165 && r > g + 48 && g > b + 12) {
            if (drawing === 'whole trout') {
                const pixel = i / 4;
                const x = pixel % w;
                const y = Math.floor(pixel / w);
                // A rounded canvas edge can hide the outer pixel of a clipped fish.
                if (x < .02 * w || x >= .98 * w || y < .02 * h || y >= .98 * h) {
                    return false;
                }
            }
            orange++;
        }
        if (r > 135 && r > g + 28 && g > b + 50) {
            gold++;
        }
        if (r > 120 && r > g + 50 && Math.abs(g - b) < 18) {
            red++;
        }
        if (g > r + 45 && b > r + 45) {
            turquoise++;
        }
    }
    const area = w * h;
    const visible = drawing === 'boot'
        ? gold > area * .01 && red > area * .0001
        : orange > area * .003;
    return visible && turquoise > area * minimumWater;
}

export async function holdWorldSave(afterArchive = false) {
    const acquired = Promise.withResolvers<void>();
    const unlocked = Promise.withResolvers<void>();
    void navigator.locks.request('fjordfall-worlds', () => {
        acquired.resolve();
        return unlocked.promise;
    });
    // A new placement first archives a version, then commits the world under the same lock.
    if (afterArchive) {
        document.dispatchEvent(new Event('release-save'));
    }
    document.addEventListener('release-save', () => unlocked.resolve(), { once: true });
    await acquired.promise;
}

export async function drawSquare(page: Page) {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'Colour #ab74ce').click();
    await fillSquare(page);
}

export async function fillSquare(page: Page) {
    await button(page, 'More tools').click();
    await button(page, 'Rectangle').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x - 9.5 * cell, y - 9.5 * cell);
    await page.mouse.down();
    await page.mouse.move(x + 9.5 * cell, y + 9.5 * cell);
    await page.mouse.up();
    await button(page, 'Fill').click();
    await canvas.click();
}

export async function drawDragon(page: Page) {
    await drawSquare(page);
    await button(page, 'Make it magical').click();
    await button(page, 'Dragon').click();
    await button(page, 'Keep idea').click();
}

export async function drawBoot(page: Page) {
    const rect = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const scale = Math.min(rect.width, rect.height) / 64;
    function point([x, y]: number[]) {
        return [rect.x + rect.width / 2 + (x - 31.5) * scale, rect.y + rect.height / 2 + (y - 31.5) * scale] as const;
    }
    async function stroke(path: number[][]) {
        await page.mouse.move(...point(path[0]));
        await page.mouse.down();
        for (const pixel of path.slice(1)) {
            await page.mouse.move(...point(pixel), { steps: 4 });
        }
        await page.mouse.up();
    }

    await button(page, 'Colour #ffad3c').click();
    await stroke([[17, 17], [32, 17], [31, 33], [34, 36], [44, 36], [48, 39], [49, 45], [15, 45], [17, 17]]);
    await button(page, 'Fill').click();
    await page.mouse.click(...point([21, 24]));
    await button(page, 'Colour #cc4144').click();
    await button(page, 'Brush').click();
    await stroke([[26, 25], [26, 26]]);
    await button(page, 'Colour #455366').click();
    await stroke([[16, 45], [48, 45]]);
}

export async function changePlaySpeed(page: Page, rate: '0' | '0.25' | '1') {
    await button(page, 'Play menu').click();
    await page.getByRole('combobox', { name: 'Play speed' }).selectOption(rate);
}

export async function placementPrecision(page: Page) {
    await button(page, 'More tools').click();
    await page.getByText('Advanced', { exact: true }).click();
}

export function worldName(page: Page) {
    return button(page, 'Worlds').locator('.world-name');
}

// Phone history controls overlay the canvas and change independently of the paint.
export function workshopFrame(canvas: Locator, name?: string) {
    return canvas.screenshot({
        style: '.studio.workshop .history { visibility: hidden; }',
        scale: 'css',
        path: name && test.info().outputPath(name + '.png')
    });
}
