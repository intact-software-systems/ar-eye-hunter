import { expect, test } from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import {
    button,
    changePlaySpeed,
    picture,
    place
} from './studio-controls.ts';
test.beforeEach(async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
});
test('use the highlighted creation by keyboard or touch and resume driving it from Home', async ({ page }) => {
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
    await menu.getByRole('button', { name: 'Drive Creation 1' }).click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await expect(actions).toBeHidden();
    await button(page, 'Home screen').click();
    const resume = button(page, 'Continue');
    await expect.soft(resume).toHaveAccessibleDescription('Resume · Fjordfall · Creation 1', { timeout: 2000 });
    await resume.click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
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
    await changePlaySpeed(page, '0');
    await button(page, 'Photo mode').click();
    await expect(page.getByLabel('Photo preview')).toBeVisible();
    await expect.poll(mintPixels).toBeLessThan(40);
});

test('long creation names leave the action and drawer reachable on a small screen', async ({ page }) => {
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
    await button(page, 'Customise action').click();
    await page.getByLabel('Action name').fill('Discard me');
    await page.goBack();
    await expect(button(page, 'Customise action')).toBeFocused();
    await page.goBack();
    await expect(button(page, 'Actions for ' + name)).toBeFocused();
    await expect(primary).toBeVisible();
    await button(page, 'Actions for ' + name).click();
    await menu.getByRole('button', { name: 'Drive ' + name }).click();
    await expect(button(page, 'Exit ' + name)).toBeInViewport({ ratio: 1 });
});

test('personalise a primary action on this device and restore the original', async ({ page }) => {
    await button(page, 'Drive').click();
    await button(page, 'Keep ability').click();
    await button(page, 'Enter world').click();
    const actions = button(page, 'Actions for Creation 1');
    await actions.click();
    await button(page, 'Customise action').click({ timeout: 2500 });
    await page.getByLabel('Action name').fill('  ');
    await button(page, 'Save label').click();
    await expect(page.getByRole('alert')).toContainText('1 to 24');
    await page.getByLabel('Action name').fill('Sail');
    await expect.soft(page.getByRole('alert')).toHaveCount(0, { timeout: 700 });
    expect.soft((await page.getByLabel('Action icon').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.getByLabel('Action icon').selectOption('★');
    await picture(page, 'edit-action');
    await button(page, 'Save label').click();
    const custom = button(page, '★ Sail');
    await expect(custom).toBeVisible();
    await picture(page, 'custom-action');
    await button(page, 'Edit world').click();
    await button(page, 'Shape').click();
    await page.getByLabel('Object name').fill('Ferry');
    await page.getByLabel('Object name').press('Enter');
    await button(page, 'Enter world').click();
    await expect(button(page, 'Actions for Ferry')).toBeVisible();
    await expect(custom).toBeVisible();
    await custom.click();
    await expect(button(page, 'Exit Ferry')).toBeVisible();
    await button(page, 'Play menu').click();
    await button(page, 'Reset').click();
    await button(page, 'Actions for Ferry').click();
    await button(page, 'Customise action').click();
    await button(page, 'Use original').click();
    await expect(button(page, 'Drive Ferry')).toBeVisible();
});

test('keyboard users can cancel a label change and return to the menu', async ({ page }) => {
    await button(page, 'Drive').click();
    await button(page, 'Keep ability').click();
    await button(page, 'Enter world').click();
    const actions = button(page, 'Actions for Creation 1');
    await expect(actions).toBeVisible();
    await page.keyboard.press('x');
    const customise = button(page, 'Customise action');
    await customise.press('Enter');
    await expect(page.getByLabel('Action name')).toBeFocused();
    await page.keyboard.type('example');
    await button(page, 'Back').press('Enter');
    await expect(customise).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(actions).toBeFocused();
    await expect(button(page, 'Drive Creation 1')).toBeVisible();
});

test('keep the default action usable and explain when private labels cannot load', async ({ page }) => {
    await button(page, 'Drive').click();
    await button(page, 'Keep ability').click();
    await failDatabaseOpen(page, 'fjordfall-action-labels', 'always');
    await button(page, 'Enter world').click();
    await button(page, 'Actions for Creation 1').click();
    const menu = page.getByRole('dialog', { name: 'Creation 1 actions' });
    await expect(menu.getByRole('alert')).toContainText('Cannot load', { timeout: 2500 });
    await menu.getByRole('button', { name: 'Drive Creation 1' }).click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
});

test('nearby actions leave the centre clear after rotation and return focus', async ({ page }) => {
    await button(page, 'Drive').click();
    await button(page, 'Keep ability').click();
    await button(page, 'Enter world').click();
    const trigger = button(page, 'Actions for Creation 1');
    await trigger.click();
    const actions = page.getByRole('dialog', { name: 'Creation 1 actions' });
    for (const [width, height] of [[320, 568], [390, 780], [568, 320], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        await expect(actions).toBeInViewport({ ratio: .98 });
        const box = (await actions.boundingBox())!;
        expect(box.x >= width / 2 || box.y >= height / 2).toBe(true);
        for (
            const name of [
                'Drive Creation 1',
                'Close',
                'Move',
                'Shape',
                'Guide to creation',
                'Make another',
                'Edit creation',
                'Customise action'
            ]
        ) {
            const choice = actions.getByRole('button', { name, exact: true });
            await expect(choice).toBeInViewport({ ratio: .98 });
            expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        await picture(page, 'actions-' + width);
    }
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
});
