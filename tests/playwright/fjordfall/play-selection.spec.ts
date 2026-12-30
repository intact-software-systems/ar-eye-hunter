import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    drawSquare,
    place,
    worldFile,
    worldName
} from './studio-controls.ts';

interface ResidentPoint {
    readonly x: number;
    readonly y: number;
}

test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await drawSquare(page);
    await place(page);
});

async function enter(page: Page): Promise<ResidentPoint> {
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
    await expect(menu.getByRole('button', { name: /^(Play|Visit nearby)$/ })).toHaveCount(0);
    await expect(menu).toContainText('You’re nearby');
    for (const action of ['Powers', 'Edit creation', 'Move']) {
        await expect(menu.getByRole('button', { name: action, exact: true })).toBeInViewport();
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('x');
    await menu.getByRole('button', { name: 'Powers' }).click();
    await expect(button(page, 'Swim')).toBeVisible();
    await expect(button(page, 'Apply changes')).toBeVisible();
});

test('return to the unfinished edit from Play without starting another change', async ({ page }) => {
    await button(page, 'Powers').click();
    await button(page, 'Fly').click();
    await enter(page);
    await button(page, 'Actions for Creation 1').click();
    const menu = page.getByRole('dialog', { name: 'Creation 1 actions' });
    await expect(menu.getByRole('button', { name: /^(Move|Edit creation|Powers|Make another|Shape)$/ })).toHaveCount(0);
    await menu.getByRole('button', { name: 'Resume edit' }).click();
    await button(page, 'Powers').click();
    await expect(button(page, 'Fly')).toHaveAttribute('aria-pressed', 'true');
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

async function importPair(page: Page) {
    const { world } = await worldFile(page);
    const [first] = world.objects;
    const second = { ...first, id: 'second', name: 'Blue moon', z: first.z - 4 };
    await page.getByLabel('Import world').setInputFiles({
        name: 'overlap.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, id: 'pair', name: 'Pair', objects: [first, second] }))
    });
    await expect(worldName(page)).toHaveText('Pair');
}

async function chooseFarther(page: Page, hasTouch: boolean) {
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
    await expect(menu).toBeVisible();
    return menu;
}

test('a resident edit prevents a new visit to a distant creation', async ({ page, hasTouch }) => {
    await importPair(page);
    await button(page, 'Creation 1').click();
    await button(page, 'Edit creation').click();
    const menu = await chooseFarther(page, hasTouch);
    await expect(menu.getByRole('button', { name: /^(Visit nearby|Steer it|Swim as it)$/ })).toHaveCount(0, {
        timeout: 1500
    });
    await menu.getByRole('button', { name: 'Resume editing Creation 1' }).click();
    await expect(page.getByLabel('Object name')).toHaveValue('Creation 1');
    await expect(button(page, 'Apply changes')).toBeVisible();
});

test('choose the farther of two creations in line and play near it', async ({ page, hasTouch }) => {
    await importPair(page);
    const menu = await chooseFarther(page, hasTouch);
    await expect(menu).toContainText('Stay');
    await menu.getByRole('button', { name: 'Visit nearby', exact: true }).click();
    await expect(button(page, 'Actions for Blue moon')).toBeVisible();
});

test('parked Build work survives opening another resident’s actions in Play', async ({ page }) => {
    await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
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
    await button(page, 'Make copies').click();
    await button(page, 'Place 3 copies').click();
    await expect(page.getByText('3 selected', { exact: true })).toBeVisible();
    await button(page, 'Group').click();
    const { world } = await worldFile(page);
    const companion = world.objects.find((item) => item.group && item.group !== item.id)!;
    await page.getByText('My library', { exact: true }).click();
    await button(page, 'Choose resident in Fjordfall').click();
    const location = '(' + companion.x.toFixed(1) + ', ' + companion.z.toFixed(1) + ')';
    const resident = page.getByRole('group', { name: location }).filter({ hasText: companion.name });
    await resident.getByRole('button', { name: 'Move in Fjordfall' }).click();
    await expect(page.getByText('My library', { exact: true })).toBeHidden();
    await expect(button(page, 'Move here')).toBeVisible();
});

test('grouped Powers do not strand a float on land', async ({ page }) => {
    await button(page, 'Make copies').click();
    await button(page, 'Place 3 copies').click();
    await expect(page.getByText('3 selected', { exact: true })).toBeVisible();
    await button(page, 'Group').click();
    await button(page, 'Powers').click();
    await button(page, 'Float').click();
    await button(page, 'Test as is').click();
    await expect(page.getByText('Test only', { exact: true })).toBeVisible();
    await expect(page.getByText(/To keep it, go Back/)).toHaveCount(0, { timeout: 1200 });
    await expect(button(page, 'Place in world')).toHaveCount(0);
    await button(page, 'Back').click();
    await button(page, 'Apply changes').click();
    await expect(page.getByText('Ungroup before moving this creation to water.', { exact: true })).toBeVisible();
    await button(page, 'Discard edits').click();
    await expect(button(page, 'Ungroup')).toBeVisible();
});

test('the selected Build creation offers a visit and opens the explorer beside it', async ({ page }) => {
    await page.getByLabel('Fjordfall landscape').press('Shift+F10');
    const menu = page.getByRole('dialog', { name: 'Creation actions' });
    await expect(menu).toContainText('Creation 1');
    await menu.getByRole('button', { name: 'Visit nearby', exact: true }).click();
    await expect(button(page, 'Actions for Creation 1')).toBeVisible();
});

test('a wide view keeps the explorer outside action range', async ({ page }) => {
    const view = button(page, 'Watch');
    await expect(view).toHaveAccessibleDescription(/Creation 1.*farther away/);
    await expect(view).toBeInViewport({ timeout: 1500 });
    await expect(button(page, 'Visit nearby')).toBeVisible();
    await view.click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await expect(button(page, 'Actions for Creation 1')).toBeHidden();
});

test('a placed flier has one steering shortcut in Build', async ({ page }) => {
    for (const name of ['Powers', 'Fly', 'Apply changes', 'Build tools']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Visit creation')).toBeHidden({ timeout: 1500 });
    await button(page, 'Steer it').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
});

test('watching a swimmer from Build keeps the explorer in control', async ({ page }) => {
    for (const name of ['Powers', 'Swim', 'Choose water', 'Move here', 'Build tools']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Swim as it')).toBeVisible();
    await button(page, 'Watch').click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await expect(button(page, 'Dive')).toBeHidden();
});
