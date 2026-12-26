import type { Page } from '@playwright/test';
import sharp from 'sharp';

// Count separate bands of orange pigment at play height, away from the roof and greeting banner.
export async function visibleTrout(page: Page) {
    const { data, info } = await sharp(await page.screenshot()).removeAlpha().raw().toBuffer({
        resolveWithObject: true
    });
    const { width, height } = info;
    let count = 0;
    let start = -1;
    let end = -1;
    for (let x = 0; x < width; x++) {
        let paint = 0;
        for (let y = Math.floor(height * .42); y < height * .62; y++) {
            const i = (y * width + x) * 3;
            if (data[i] > 175 && data[i] > data[i + 1] + 55 && data[i + 1] > data[i + 2] + 24) {
                paint++;
            }
        }
        if (paint >= 3) {
            if (start < 0) {
                start = x;
            }
            end = x;
        }
        if (start >= 0 && x - end > width * .025) {
            if (start > width * .025 && end - start > Math.min(width, height) * .08) {
                count++;
            }
            start = -1;
        }
    }
    return count;
}
