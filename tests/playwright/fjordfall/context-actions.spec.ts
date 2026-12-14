import { expect, test } from '@playwright/test';
import { button, picture, place } from './studio-controls.ts';
test.beforeEach(async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await place(page);
});
test('use the highlighted creation by keyboard or touch', async ({ page }) => {
    await button(page, 'Drive').click();
    await button(page, 'Keep ability').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Drive Creation 1')).toBeVisible();
    const actions = button(page, 'Actions for Creation 1');
    await expect(actions).toBeVisible();
    await picture(page, 'actions-target');
    await page.keyboard.press('x');
    const menu = page.getByRole('dialog', { name: 'Creation 1 actions' });
    await expect(menu).toBeVisible();
    await picture(page, 'actions');
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await actions.click();
    await button(page, 'Show list').click();
    await picture(page, 'actions-list');
    await menu.getByRole('button', { name: 'Drive Creation 1' }).click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await expect(actions).toBeHidden();
});
test('guide and edit a plain creation and resume walking', async ({ page }) => {
    await button(page, 'Enter world').click();
    const actions = button(page, 'Actions for Creation 1');
    await actions.click({ timeout: 5000 });
    await button(page, 'Guide to creation').click();
    await expect(page.getByLabel('Waypoint directions')).toContainText('Creation 1');
    await actions.click();
    await button(page, 'Edit creation').click();
    await button(page, 'Apply changes').click();
    await button(page, 'Resume play').click();
    await expect(actions).toBeVisible();
});
test('highlight the target without drawing the frame into a photo', async ({ page }) => {
    await button(page, 'Enter world').click();
    await expect(button(page, 'Free flight')).toBeVisible();
    async function mintPixels() {
        return page.evaluate(async (bytes) => {
            const image = new Image();
            image.src = 'data:image/png;base64,' + bytes;
            await image.decode();
            const canvas = document.createElement('canvas');
            const w = canvas.width = image.width, h = canvas.height = image.height;
            const context = canvas.getContext('2d')!;
            context.drawImage(image, 0, 0);
            const pixels = context.getImageData(0, 0, w, h).data;
            let mint = 0;
            for (let i = 0; i < pixels.length; i += 4) {
                if (Math.abs(pixels[i] - 80) < 5 && pixels[i + 1] > 250 && Math.abs(pixels[i + 2] - 210) < 5) {
                    mint++;
                }
            }
            return mint;
        }, (await page.screenshot()).toString('base64'));
    }
    await expect.poll(mintPixels).toBeGreaterThan(40);
    await page.getByLabel('Play speed').selectOption('0');
    await button(page, 'Photo mode').click();
    await expect(page.getByLabel('Photo preview')).toBeVisible();
    await expect.poll(mintPixels).toBeLessThan(40);
});

test('long creation names leave the action and wheel reachable on a small screen', async ({ page }) => {
    const name = 'W'.repeat(48);
    await button(page, 'Shape').click();
    await page.getByLabel('Object name').fill(name);
    await page.getByLabel('Object name').press('Enter');
    await button(page, 'Abilities').click();
    await button(page, 'Drive').click();
    await button(page, 'Keep ability').click();
    await button(page, 'Enter world').click();
    await page.setViewportSize({ width: 320, height: 568 });
    const primary = button(page, 'Drive ' + name);
    await expect(primary).toBeInViewport({ ratio: 1, timeout: 2500 });
    expect(await primary.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    await button(page, 'Actions for ' + name).click();
    const menu = page.getByRole('dialog', { name: name + ' actions' });
    await expect(menu).toBeVisible();
    expect(await menu.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    await menu.getByRole('button', { name: 'Drive ' + name }).click();
    await expect(button(page, 'Exit ' + name)).toBeInViewport({ ratio: 1 });
});
