import type { Page } from '@playwright/test';

export async function holdNextRead(page: Page, path: string) {
        const held = Promise.withResolvers<void>();
        const delivered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        await page.route(path, async (route) => {
            const response = await route.fetch();
            held.resolve();
            await release.promise;
            await route.fulfill({ response });
            delivered.resolve();
        }, { times: 1 });
    return {held:held.promise,release:()=>release.resolve(),delivered:delivered.promise};
}
