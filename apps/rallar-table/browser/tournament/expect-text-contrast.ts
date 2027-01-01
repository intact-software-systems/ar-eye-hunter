import { expect, type Locator } from '@playwright/test';

export async function expectTextContrast(text: Locator) {
    await expect(text).toBeVisible();
    const contrast = await text.evaluate((element) => {
        function computeLuminance(rgb: string) {
            const [red, green, blue] = Array.from(rgb.matchAll(/\d+/g), ([value]) => {
                const channel = Number(value) / 255;
                return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
        }
        const ink = computeLuminance(getComputedStyle(element).color);
        for (let node: Element | null = element; node; node = node.parentElement) {
            const background = getComputedStyle(node).backgroundColor;
            if (background.startsWith('rgb(')) {
                const paper = computeLuminance(background);
                return (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05);
            }
        }
        throw new Error('Missing opaque background.');
    });
    expect(contrast, String(text)).toBeGreaterThanOrEqual(4.5);
}
