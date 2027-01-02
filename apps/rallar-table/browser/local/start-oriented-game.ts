import { expect, type Page } from '@playwright/test';

// A keyboard move leaves Ready as the last touch. Tap off-centre first so the next handoff isn't a double tap.
export const readyBeforeKeyboardMove = { position: { x: 24, y: 24 } };

export async function startOrientedGame(page: Page, title: string, rendering?: 'canvas' | 'flat') {
    if (rendering === 'flat') {
        await page.addInitScript(() => {
            HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
                apply(getContext, canvas, args) {
                    return args[0].startsWith('webgl') ? null : Reflect.apply(getContext, canvas, args);
                }
            });
        });
    }
    await page.goto('/');
    await page.getByRole('region', { name: 'All games' }).getByText(title, { exact: true }).tap();
    await page.getByRole('button', { name: 'Same Screen', exact: true }).tap();
    await page.getByRole('button', { name: 'Pass and play' }).tap();
    const facePlayer = page.getByLabel('Face the active player');
    await expect(facePlayer).not.toBeChecked();
    await facePlayer.check();
    await page.getByRole('button', { name: /Start game/ }).tap();
    if (rendering) {
        await expect(page.locator('canvas')).toBeVisible({ visible: rendering === 'canvas' });
    }
    return facePlayer;
}
