import { expect, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';

/** Every player agrees in the page's own panel. Gives the link that the panel then shows. */
export async function agreeToViewing(players: readonly Page[]): Promise<string> {
    for (const [index, player] of players.entries()) {
        await player.getByText('Let people watch').click();
        await expect(player.getByText(`Players who agreed: ${index} of ${players.length}.`)).toBeVisible();
        await player.getByRole('button', { name: 'I agree' }).click();
    }
    for (const player of players) {
        await expect(player.getByText('Let people watch · Others can watch now')).toBeVisible();
    }
    return await players[0]!.getByLabel('Link for viewers').inputValue();
}

export async function stopViewing(player: Page): Promise<void> {
    await player.getByRole('button', { name: 'Stop the viewing' }).click();
}

interface Viewer {
    readonly page: Page;
    /** What the page asked the API for, without the one connection that it watches by. */
    readonly apiRequests: readonly string[];
}

/** Opens the link in a browser that knows nothing of the room and has no account. */
export async function openViewer(browser: Browser, link: string, options?: BrowserContextOptions): Promise<Viewer> {
    const page = await browser.newPage(options);
    const apiRequests: string[] = [];
    page.on('request', (request) => {
        if (new URL(request.url()).pathname.startsWith('/api/')) {
            apiRequests.push(request.url());
        }
    });
    await page.goto(link);
    return { page, apiRequests };
}

export async function expectViewingEnded(viewer: Page): Promise<void> {
    await expect(viewer.getByText('There is nothing to watch at this link.')).toBeVisible();
}
