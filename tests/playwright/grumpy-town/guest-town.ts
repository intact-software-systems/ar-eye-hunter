import { expect, type Page } from '@playwright/test';

/** Opens a private town without an account, and answers its guest invitation. */
export async function openGuestTown(creator: Page, openedWithinMs = 15_000): Promise<string> {
    await creator.goto('/');
    await creator.getByRole('button', { name: 'Start a game', exact: true }).click();
    const link = creator.getByLabel('Guest invitation link');
    await expect(link).toHaveValue(/\/guest#/, { timeout: openedWithinMs });
    return link.inputValue();
}

/** Joins the hosted match of a town, up to the player's Ready button. */
export async function joinGuestTown(friend: Page, invitation: string, seatedWithinMs = 25_000): Promise<void> {
    await friend.goto(invitation);
    await friend.getByRole('button', { name: 'Join this town' }).click();
    await expect(friend.getByRole('button', { name: 'Ready', exact: true })).toBeEnabled({ timeout: seatedWithinMs });
}

export async function startGuestRound(director: Page, players: readonly Page[]): Promise<void> {
    for (const player of players) {
        await player.getByRole('button', { name: 'Ready', exact: true }).click();
    }
    await director.getByRole('button', { name: 'Start round' }).click();
    for (const player of players) {
        await expect(player.locator('#online-game')).toHaveAttribute('data-phase', 'playing', { timeout: 25_000 });
    }
}
