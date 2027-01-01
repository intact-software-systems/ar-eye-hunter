import { expect, type Page } from '@playwright/test';

// Isolate the WebGL geometry from browser-specific JPEG compositing.
const sceneOnly = {
    style: '.backdrop, .paper, .phase, #outcome, #drawing { visibility: hidden !important } ' +
        '.board { background: white !important }'
};

/** Each guest's rendered scene matches the host's within two levels per colour channel. */
export async function expectSharedPoses(host: Page, guests: readonly Page[]): Promise<void> {
    const hostFrame = await host.locator('#scene').screenshot(sceneOnly);
    for (const page of guests) {
        const guestFrame = await page.locator('#scene').screenshot(sceneOnly);
        const difference = await page.evaluate(async (frames) => {
            const [hostPixels, guestPixels] = await Promise.all(frames.map(async (frame) => {
                // The page headers allow a picture from a `data:` address, and no request to one.
                const image = new Image();
                image.src = 'data:image/png;base64,' + frame;
                await image.decode();
                const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
                if (context === null) {
                    throw new Error('The scene comparison has no 2D context.');
                }
                context.drawImage(image, 0, 0);
                return context.getImageData(0, 0, image.width, image.height);
            }));
            if (hostPixels.width !== guestPixels.width || hostPixels.height !== guestPixels.height) {
                return Infinity;
            }
            return hostPixels.data.reduce(
                (max, value, index) => Math.max(max, Math.abs(value - guestPixels.data[index])),
                0
            );
        }, [hostFrame.toString('base64'), guestFrame.toString('base64')]);
        expect(difference).toBeLessThanOrEqual(2);
    }
}
