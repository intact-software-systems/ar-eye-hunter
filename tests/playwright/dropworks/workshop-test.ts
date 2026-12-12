import {
    expect,
    test,
    type BrowserContext,
    type Page,
    type ViewportSize
} from '@playwright/test';

/** Opens one player's browser at `url`, runs `setup` on the loaded page, and joins the shared workshop. */
export type OpenWorkshopPlayer = (url: string, setup?: (page: Page) => Promise<void>) => Promise<Page>;

interface WorkshopFixtures {
    readonly player: OpenWorkshopPlayer;
}

interface WorkshopOptions {
    /** Every player's viewport; a spec that needs another size sets it with `workshopTest.use`. */
    readonly playerViewport: ViewportSize;
}

/** Each player has its own browser context, closed when the test ends. */
export const workshopTest = test.extend<WorkshopFixtures & WorkshopOptions>({
    playerViewport: [{ width: 830, height: 700 }, { option: true }],
    player: async ({ browser, baseURL, playerViewport }, use) => {
        const contexts: BrowserContext[] = [];
        try {
            await use(async (url, setup) => {
                const context = await browser.newContext({
                    baseURL,
                    viewport: playerViewport,
                    ignoreHTTPSErrors: process.env.DROPWORKS_TEST_SELF_SIGNED === '1'
                });
                contexts.push(context);
                const page = await context.newPage();
                expect((await page.goto(url))?.ok()).toBe(true);
                if (setup) {
                    await setup(page);
                }
                if (url === '/') {
                    await page.getByRole('button', { name: 'Play with friends' }).click();
                }
                await page.locator('#multiplayer').click();
                if (url === '/') {
                    await page.getByRole('button', { name: 'Hide QR code' }).click();
                }
                await expect(page.locator('#room-status')).toContainText('/4 players', { timeout: 25000 });
                return page;
            });
        }
        finally {
            await Promise.all(contexts.map((context) => context.close()));
        }
    }
});
