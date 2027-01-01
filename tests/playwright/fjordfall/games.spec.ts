import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button, picture } from './studio-controls.ts';

async function expectSoloWin(page: Page) {
    // Under software rendering, 18 wall seconds advanced the course clock by only three.
    const timeout = test.info().project.name === 'phone' ? 18000 : 45000;
    await expect(page.getByText(/solo won/)).toBeVisible({ timeout });
}

async function finishCourse(page: Page) {
    await page.keyboard.down('w');
    try {
        await expectSoloWin(page);
    }
    finally {
        await page.keyboard.up('w');
    }
}

test('play an editable race, finish and restart', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Race').click();
    await expect(page.getByLabel('Time limit')).toHaveValue('90');
    await button(page, 'Enter world').click();
    await expect(page.getByText(/Pass the blue gates/)).toBeVisible();
    await finishCourse(page);
    await button(page, 'Play menu').click();
    await button(page, 'Reset').click();
    await expect(page.getByText(/solo won/)).toBeHidden();
});

test('cancel replacing a custom game with no objects, then edit a rescue', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Create game').click();
    await page.getByLabel('Instructions', { exact: true }).fill('Protect my course');
    page.once('dialog', (dialog) => dialog.dismiss());
    await button(page, 'Race').click();
    await expect(page.getByLabel('Instructions', { exact: true })).toHaveValue('Protect my course', { timeout: 2000 });
    page.once('dialog', (dialog) => dialog.accept());
    await button(page, 'Rescue').click();
    await expect(page.getByLabel('Stranded trout objective')).toHaveValue('Collect');
    await button(page, 'Enter world').click();
    await expect(page.getByText(/Rescue the trout/)).toBeVisible();
    await picture(page, 'rescue');
});

test('walk the reef and recover three treasures underwater', async ({ page, browserName }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    const reef = button(page, 'Underwater adventure');
    await expect(reef).toBeVisible({ timeout: 2500 });
    if (test.info().project.use.hasTouch) {
        await reef.tap();
    }
    else {
        await reef.click();
    }
    await expect(page.getByLabel('Walk on the seabed')).toBeChecked();
    await button(page, 'Enter world').click();
    await expect(page.getByText(/Underwater · 2.4 m deep/)).toBeVisible();
    await expect(page.getByText(/Find the pearl/)).toBeVisible();
    await picture(page, 'reef');
    if (test.info().project.name === 'desktop') {
        await finishCourse(page);
    }
    else if (browserName === 'webkit') {
        const stick = (await button(page, 'Movement stick').boundingBox())!;
        await page.mouse.move(stick.x + stick.width / 2, stick.y + 8);
        await page.mouse.down();
        await expectSoloWin(page);
        await page.mouse.up();
    }
    else {
        const stick = (await button(page, 'Movement stick').boundingBox())!;
        const touch = await page.context().newCDPSession(page);
        const point = { id: 1, x: stick.x + stick.width / 2, y: stick.y + 8 };
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
        await expectSoloWin(page);
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    await expect(page.getByText(/Pearl · Coral · Shell/)).toBeVisible();
});

test('edit and try cooperative building with shared construction progress', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    const building = button(page, 'Cooperative building');
    await expect(building).toBeVisible({ timeout: 2000 });
    await building.click();
    await expect(page.getByLabel('Timber tower objective')).toHaveValue('Build');
    await expect(page.getByLabel('Copper tower objective')).toHaveValue('Build');
    await expect(page.getByText(/Each build site/)).toBeVisible();
    await button(page, 'Enter world').click();
    await expect(page.getByText(/Built 0 \/ 2/)).toBeVisible();
    await picture(page, 'gate-start');
});

test('cancel, undo and enter an untimed Sandbox with quick building', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Race').click();
    const sandbox = button(page, 'Sandbox');
    await expect(sandbox).toBeVisible({ timeout: 2000 });
    page.once('dialog', (dialog) => dialog.dismiss());
    await sandbox.click();
    await expect(page.getByLabel('Time limit')).toHaveValue('90');
    page.once('dialog', (dialog) => dialog.accept());
    await sandbox.click();
    await expect(page.getByLabel('Time limit')).toHaveCount(0);
    await button(page, 'Undo').click();
    await expect(page.getByLabel('Time limit')).toHaveValue('90');
    await button(page, 'Redo').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Quick build')).toBeVisible();
    await expect(page.getByText('Leaderboard')).toHaveCount(0);
    await picture(page, 'playground');
    await button(page, 'Quick build').click();
    await expect(button(page, 'Edit terrain')).toBeEnabled();
});

test('make a crafting station from two treasures and use the result', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Treasure').click();
    const station = page.getByLabel('Sunstone objective');
    await expect(station.locator('option[value="Craft"]')).toHaveCount(1, { timeout: 1500 });
    await station.selectOption('Craft');
    await expect(page.getByLabel('First ingredient')).toHaveValue('Amber');
    await expect(page.getByLabel('Second ingredient')).toHaveValue('Topaz');
    await page.getByLabel('Crafted item').fill('Sun charm');
    if (test.info().project.name === 'phone') {
        await button(page, 'Expand tools').click();
        await page.getByRole('group', { name: 'Sunstone' }).scrollIntoViewIfNeeded();
    }
    const recipe = page.getByText('Amber + Topaz → Sun charm');
    await recipe.scrollIntoViewIfNeeded();
    await expect(recipe).toBeInViewport();
    await picture(page, 'recipe');
    for (const field of ['First ingredient', 'Second ingredient']) {
        expect((await page.getByLabel(field).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await page.getByLabel('Amber objective').selectOption('');
    await expect(page.getByText('Add a source for Amber or choose a different ingredient.')).toBeVisible({
        timeout: 1500
    });
    await button(page, 'Undo').click();
    await expect(page.getByText(/Add a source for Amber/)).toHaveCount(0);
    await station.selectOption('Collect');
    await expect(page.getByLabel('First ingredient')).toHaveCount(0);
    await button(page, 'Undo').click();
    await expect(page.getByLabel('Crafted item')).toHaveValue('Sun charm');
    await button(page, 'Enter world').click();
    await finishCourse(page);
    await expect(page.getByText(/Sun charm/).first()).toBeVisible();
});

test('edit a rescue quest, rearrange its steps and read the trout dialogue', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Rescue').click();
    await expect(page.getByLabel('Ordered quest')).toBeChecked({ timeout: 1800 });
    await button(page, 'Move Bridge shelter earlier').click();
    await button(page, 'Move Bridge shelter earlier').click();
    await expect(page.getByText('Supply Trout before this step.')).toBeVisible({ timeout: 1500 });
    await button(page, 'Move Bridge shelter later').click();
    await button(page, 'Move Bridge shelter later').click();
    await expect(page.getByText('Supply Trout before this step.')).toHaveCount(0);
    await button(page, 'Move Safe bank earlier').click();
    await expect(page.getByRole('list', { name: 'Quest steps' }).getByRole('listitem').first()).toContainText(
        'Safe bank'
    );
    await button(page, 'Undo').click();
    await page.getByLabel('Stranded trout dialogue').fill('I need a lift to the bridge!');
    await button(page, 'Enter world').click();
    await expect(page.getByText('Stranded trout says “I need a lift to the bridge!”')).toBeVisible();
    await expect(page.getByText(/Quest 0 \/ 3 · Collect Stranded trout/)).toBeVisible();
    await picture(page, 'quest');
    // The gate replaces the bank dialogue after 350 ms. Capture the visible text
    // on the frame it appears, before a retrying locator can skip the whole step.
    await page.keyboard.down('w');
    try {
        await page.waitForFunction(
            () => {
                const text = document.body.innerText;
                return text.includes('Quest 1 / 3 · Reach Safe bank') &&
                    text.includes('Safe bank says “Walk through the blue gate. Watch out for red rocks!”');
            },
            undefined,
            { polling: 'raf', timeout: 14000 }
        );
    }
    finally {
        await page.keyboard.up('w');
    }
});

test('play two rounds, read cumulative standings and reset the series', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Treasure').click();
    const rounds = page.getByRole('combobox', { name: 'Rounds' });
    await expect(rounds).toBeVisible({ timeout: 1500 });
    expect((await rounds.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await rounds.selectOption('2');
    await page.getByLabel('Winning score').fill('10');
    await page.getByLabel('Instructions', { exact: true }).fill('Collect one gem each round.');
    await button(page, 'Enter world').click();
    await expect(page.getByText(/Round 1 of 2/)).toBeVisible();
    await page.keyboard.down('w');
    await expect(page.getByText(/Next round in/)).toBeVisible({ timeout: 18000 });
    await expect(button(page, 'Play again')).toBeHidden({ timeout: 800 });
    await expect(button(page, 'Save as an app')).toBeHidden();
    await page.keyboard.up('w');
    await expect(page.getByText(/Round 2 of 2/)).toBeVisible({ timeout: 18000 });
    await page.getByText('Leaderboard').click();
    await expect(page.getByText('solo · 10')).toBeVisible();
    await expect(page.getByText('Lights on', { exact: true })).toHaveCount(0);
    await picture(page, 'series');
    await page.keyboard.down('w');
    await expect(page.getByText('solo won the series')).toBeVisible({ timeout: 18000 });
    await expect(button(page, 'Play again')).toBeVisible();
    await page.keyboard.up('w');
    const pointerHeld = () => page.evaluate(() => document.pointerLockElement !== null);
    await page.getByLabel('Fjordfall landscape').dblclick();
    await expect.poll(pointerHeld).toBe(true);
    await button(page, 'Save as an app').press('Enter');
    await expect(page.getByRole('dialog', { name: 'Save Fjordfall as an app' })).toBeVisible();
    await expect.poll(pointerHeld).toBe(false);
    await page.keyboard.press('Escape');
    await expect(page.getByText('solo · 20')).toBeVisible();
    await button(page, 'Play menu').click();
    await button(page, 'Reset').click();
    await expect(page.getByText(/Round 1 of 2/)).toBeVisible();
    await expect(page.getByText('solo · 20')).toHaveCount(0);
});
