import type { Page } from '@playwright/test';

/** Adds a style sheet by script. The page headers refuse the style element that Playwright's `addStyleTag` inserts. */
export async function addPageStyle(page: Page, css: string): Promise<void> {
    await page.evaluate((text) => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(text);
        document.adoptedStyleSheets.push(sheet);
    }, css);
}
