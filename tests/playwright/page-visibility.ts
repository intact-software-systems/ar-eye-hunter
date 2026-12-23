import type { Page } from '@playwright/test';

/** Headless Chromium never hides a tab, so the page reads the visibility the test gives it. */
export function installPageVisibility(): void {
    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', { get: () => visibility });
    Object.defineProperty(document, 'hidden', { get: () => visibility === 'hidden' });
    window.addEventListener('test-visibility', (event) => {
        visibility = (event as CustomEvent<DocumentVisibilityState>).detail;
        document.dispatchEvent(new Event('visibilitychange'));
    });
}

export async function setPageVisibility(page: Page, visibility: DocumentVisibilityState): Promise<void> {
    await page.evaluate((detail) => window.dispatchEvent(new CustomEvent('test-visibility', { detail })), visibility);
}
