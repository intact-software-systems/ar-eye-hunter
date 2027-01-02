import type { Page } from '@playwright/test';

type DrawnTextsWindow = Window & { drawnTexts?: string[]; };

/** From now on, until the page loads again. What stands for a moment only counts too. */
export function recordDrawnTexts(page: Page): Promise<void> {
    return page.evaluate(() => {
        const drawnTexts = [document.body.innerText];
        (window as DrawnTextsWindow).drawnTexts = drawnTexts;
        new MutationObserver(() => void drawnTexts.push(document.body.innerText))
            .observe(document.body, { childList: true, characterData: true, subtree: true });
    });
}

/** Whether the page has drawn this text at any time since the recording began. */
export function hasDrawn(page: Page, text: string): Promise<boolean> {
    return page.evaluate(
        (text) => (window as DrawnTextsWindow).drawnTexts!.some((drawn) => drawn.includes(text)),
        text
    );
}
