import { expect, test, type Page } from '@playwright/test';
import { button, drawSquare, place, worldFile, worldName } from './studio-controls.ts';

test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await drawSquare(page);
    await place(page);
});
async function enter(page: Page) {
    await button(page, 'Enter world').click();
    await expect(button(page, 'Actions for Creation 1')).toBeVisible();
    const { width, height } = page.viewportSize()!;
    return { x: width / 2, y: height * .28 };
}
test('a tap or X opens movement and Powers for this creation', async ({ page }) => {
    const { x, y } = await enter(page);
    await page.mouse.click(x, y);
    const menu = page.getByRole('dialog', { name: 'Creation 1 actions' });
    await expect(menu).toContainText('Stay');
    for (const action of ['Play', 'Powers', 'Edit creation', 'Move']) {
        await expect(menu.getByRole('button', { name: action, exact: true })).toBeInViewport();
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('x');
    await menu.getByRole('button', { name: 'Powers' }).click();
    await expect(button(page, 'Swim')).toBeVisible();
    await expect(button(page, 'Apply changes')).toBeVisible();
});
test('steering and a drag that returns to the same point never open actions', async ({ page }) => {
    const { x, y } = await enter(page);
    await page.keyboard.down('w');
    await page.mouse.click(x, y);
    await page.keyboard.up('w');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 10);
    await page.mouse.move(x, y);
    await page.mouse.up();
    await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('choose the farther of two creations in line and play near it', async ({ page, hasTouch }) => {
    const { world } = await worldFile(page);
    const [first] = world.objects;
    const second = { ...first, id: 'second', name: 'Blue moon', z: first.z - 4 };
    await page.getByLabel('Import world').setInputFiles({
        name: 'overlap.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, id: 'pair', name: 'Pair', objects: [first, second] }))
    });
    await expect(worldName(page)).toHaveText('Pair');
    const { x } = await enter(page);
    const overlapY = page.viewportSize()!.height * .46;
    if (hasTouch) {
        await page.touchscreen.tap(x, overlapY);
    }
    else {
        await page.mouse.click(x, overlapY);
    }
    const choices = page.getByRole('dialog', { name: 'Which creation?' });
    await choices.getByRole('button', { name: /2. Blue moon/ }).click();
    const menu = page.getByRole('dialog', { name: 'Blue moon actions' });
    await expect(menu).toContainText('Stay');
    await menu.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(button(page, 'Actions for Blue moon')).toBeVisible();
});

test('parked Build work survives opening another resident’s actions in Play', async ({ page }) => {
    await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
    await button(page, 'Try the trout').click();
    await button(page, 'More tools').click();
    await button(page, 'Place drawing').click();
    await button(page, 'Back one stage').click();
    const { x, y } = await enter(page);
    await page.mouse.click(x, y);
    const menu = page.getByRole('dialog', { name: 'Creation 1 actions' });
    await expect(menu).toContainText('Stay');
    await expect(menu.getByRole('button', { name: /^(Move|Edit creation|Powers|Make another|Shape)$/ })).toHaveCount(0);
    await menu.getByRole('button', { name: 'Back to placement' }).click();
    await expect(page.getByText('Place Creation 2')).toBeVisible();
});
test('moving a grouped companion from My library opens placement for the whole group', async ({ page }) => {
    await button(page, 'Repeat').click();
    await button(page, 'Place 3 copies').click();
    await expect(page.getByText('3 selected', { exact: true })).toBeVisible();
    await button(page, 'Group').click();
    const { world } = await worldFile(page);
    const companion = world.objects.find((item) => item.group && item.group !== item.id)!;
    await page.getByText('My library', { exact: true }).click();
    await button(page, 'Choose who to move').click();
    await page.getByRole('button', {
        name: '· ' + companion.name + ' · (' + companion.x.toFixed(1) + ', ' + companion.z.toFixed(1) + ')'
    }).click();
    await expect(page.getByText('My library', { exact: true })).toBeHidden();
    await expect(button(page, 'Move here')).toBeVisible();
});
test('grouped Powers do not strand a float on land', async ({ page }) => {
    await button(page, 'Repeat').click();
    await button(page, 'Place 3 copies').click();
    await expect(page.getByText('3 selected', { exact: true })).toBeVisible();
    await button(page, 'Group').click();
    await button(page, 'Powers').click();
    await button(page, 'Float').click();
    await button(page, 'Apply changes').click();
    await expect(page.getByText('Ungroup before moving this creation to water.', { exact: true })).toBeVisible();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Ungroup')).toBeVisible();
});
