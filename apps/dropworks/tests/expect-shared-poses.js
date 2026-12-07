import { expect } from '@playwright/test';

export async function expectSharedPoses(host, guests) {
    // Isolate the WebGL geometry from browser-specific JPEG compositing.
    const screenshot = { style: '.backdrop, .paper, .phase, #outcome, #drawing { visibility: hidden !important } .board { background: white !important }' };
    const hostFrame = await host.locator('#scene').screenshot(screenshot);
    for (const page of guests) {
        const guestFrame = await page.locator('#scene').screenshot(screenshot);
        const difference = await page.evaluate(async frames => {
            const [host, guest] = await Promise.all(frames.map(async frame => {
                const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + frame)).blob());
                const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
                ctx.drawImage(image, 0, 0);
                return ctx.getImageData(0, 0, image.width, image.height);
            }));
            if (host.width !== guest.width || host.height !== guest.height) return Infinity;
            return host.data.reduce((max, value, i) => Math.max(max, Math.abs(value - guest.data[i])), 0);
        }, [hostFrame.toString('base64'), guestFrame.toString('base64')]);
        expect(difference).toBeLessThanOrEqual(2);
    }
}
