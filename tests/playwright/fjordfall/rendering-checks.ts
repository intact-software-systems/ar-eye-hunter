import { expect, test, type Locator, type Page } from '@playwright/test';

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

export function workshopFrame(canvas: Locator, name?: string) {
    return canvas.screenshot({
        style: '.studio.workshop .history { visibility: hidden; }',
        scale: 'css',
        path: name && test.info().outputPath(name + '.png')
    });
}
