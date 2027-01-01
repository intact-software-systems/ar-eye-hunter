import { expect, type Page } from '@playwright/test';

/** Joins the shared workshop from the loaded page: the host from the game's own address, a guest from an invitation. */
export async function joinWorkshop(page: Page, player: 'host' | 'guest', seatedWithinMs = 25_000): Promise<void> {
    if (player === 'host') {
        await page.getByRole('button', { name: 'Play with friends' }).click();
    }
    await page.locator('#multiplayer').click();
    if (player === 'host') {
        await page.getByRole('button', { name: 'Hide QR code' }).click();
    }
    await expect(page.locator('#room-status')).toContainText('/4 players', { timeout: seatedWithinMs });
}
