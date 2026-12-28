import type { Page } from '@playwright/test';

/**
 * Stops the arena from locking the pointer, which a click or a shot asks for. While a page holds the lock, Playwright's
 * headless shell sends it pointer moves without end: they turn the view away, and they keep the browser and the page
 * busy with about one processor core each, so a shot can take seconds to be fired.
 */
export async function keepPointerFree(page: Page): Promise<void> {
    await page.getByLabel('AR Eye Hunter gameplay canvas').evaluate((canvas) => {
        canvas.requestPointerLock = async () => undefined;
    });
}
