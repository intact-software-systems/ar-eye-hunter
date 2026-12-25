import type { Page } from '@playwright/test';

/**
 * Hosted runners draw the game in software, and a click waits for drawn frames: about 2 s each at the full 1280x720.
 * A case that is not about the layout uses one of these sizes. Below 961 px AR Eye turns its operations panel into a
 * drawer and its "Close Ops" button lies over "Diag", so a case that needs the desktop panels takes the wide size.
 */
export const COMPACT_GAME_WINDOW = { width: 480, height: 270 };
export const WIDE_LOW_GAME_WINDOW = { width: 970, height: 270 };

export async function setGameWindow(pages: readonly Page[], size: typeof COMPACT_GAME_WINDOW): Promise<void> {
    await Promise.all(pages.map((page) => page.setViewportSize(size)));
}
