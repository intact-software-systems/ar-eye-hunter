import { expect, test, type Locator } from '@playwright/test';

import { drawBoardPath } from './board-browser.ts';

test('every board picture shows and has a file name that a deploy keeps for open pages', async ({ page }) => {
    await page.goto('/');
    const picker = page.getByRole('combobox', { name: 'Challenge', exact: true });
    for (const challenge of ['drawbridge', 'pancake', 'observatory', 'train', 'breakfast', 'pottery', 'department']) {
        await test.step(challenge, async () => {
            await picker.selectOption(challenge);
            await expectKeptPicture(page.locator('.backdrop'));
        });
    }

    await drawBoardPath(page, [[4, 5], [6, 5]], 4);
    await page.getByRole('button', { name: 'Drop shapes' }).click();
    const pigeon = page.locator('#comic-beat[data-result] span');
    await expect(pigeon).toBeVisible({ timeout: 25000 });
    await expectKeptPicture(pigeon);
});

/** A deploy keeps the older files of `assets/`, whose names carry a hash of their content. */
async function expectKeptPicture(element: Locator): Promise<void> {
    const picture = await element.evaluate(async (target) => {
        const image = new Image();
        image.src = getComputedStyle(target).backgroundImage.replace(/^url\("(.*)"\)$/, '$1');
        await image.decode();
        return { width: image.naturalWidth, path: new URL(image.src).pathname };
    });
    expect(picture.width).toBeGreaterThan(0);
    expect(picture.path).toMatch(/^\/assets\//);
}
