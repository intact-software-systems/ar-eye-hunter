import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { openPreviousDocument } from './open-previous-document.ts';
import { loseGraphicsContext } from './rendering-checks.ts';
import { button, worldFile } from './studio-controls.ts';

async function goHome(page: Page) {
    const home = button(page, 'Home screen');
    await expect(home).toBeInViewport({ ratio: 1, timeout: 5000 });
    const bounds = await home.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
    await home.click();
    await expect(page).toHaveURL('/');
    await expect(button(page, 'Continue')).toBeVisible();
    await button(page, 'Continue').click();
}

for (const entry of ['#studio', 'Start drawing']) {
    test('browser Back keeps Home reloadable after ' + entry + ' and can leave the app', async ({ page }) => {
        await openPreviousDocument(page);
        const home = '/?trial=home';
        await page.goto(entry === '#studio' ? home + entry : home);
        if (entry === 'Start drawing') {
            await button(page, entry).click();
        }
        await button(page, 'Home screen').click();
        await expect(button(page, 'My library')).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(home);
        await page.reload();
        await expect(button(page, 'My library')).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL('/?prior');
    });
}

test('repeated Home and Continue keep the drawing and allow Back to the previous document', async ({ page }) => {
    await openPreviousDocument(page);
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const before = await worldFile(page);
    for (const action of ['Close', 'Home screen', 'Continue', 'Home screen', 'My library']) {
        await button(page, action).click();
    }
    await page.goBack();
    await expect(page).toHaveURL('/');
    await page.goBack();
    await expect(page).toHaveURL('/?prior');
    await button(page, 'Continue').click();
    expect((await worldFile(page)).world.sketch).toEqual(before.world.sketch);
});

test('Home returns directly from each editor and keeps the drawing', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await goHome(page);
    await button(page, 'Make 3D').click();
    await goHome(page);
    await button(page, 'Place in world').click();
    await goHome(page);
    await expect(button(page, 'Place')).toBeVisible();
});

test('Home returns directly from Play and Continue reopens Play', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Play menu')).toBeVisible();
    await goHome(page);
    await expect(button(page, 'Edit world')).toBeVisible();
});

async function launchTrout(page: Page, movement: string) {
    await page.goto('/');
    for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', movement]) {
        await button(page, action).click();
    }
}

test('browser Back leaves a Play panel before steering, Home and the previous page', async ({ page }) => {
    await openPreviousDocument(page);
    await launchTrout(page, 'Swim now');
    await button(page, 'Play menu').click();
    await expect(button(page, 'Reset')).toBeVisible();
    await page.goBack();
    await expect(button(page, 'Play menu')).toBeFocused();
    await expect(button(page, 'Dive')).toBeVisible();
    await page.goBack();
    await button(page, 'Continue').click();
    await expect(button(page, 'Dive')).toBeVisible();
    await page.goBack();
    await expect(button(page, 'Continue')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL('/?prior');
});

for (const [movement, steering] of [['Fly now', 'Ascend'], ['Swim now', 'Dive'], ['Drive now', 'Gas']]) {
    test('Continue restores steering after ' + movement, async ({ page, hasTouch }) => {
        await launchTrout(page, movement);
        const keyboardDrive = movement === 'Drive now' && !hasTouch;
        const control = button(page, keyboardDrive ? 'Exit Creation 1' : steering);
        await expect(control).toBeVisible();
        await goHome(page);
        await expect(control).toBeVisible();
        if (keyboardDrive) {
            await expect(page.getByText('0 km/h', { exact: true })).toBeVisible();
            await page.keyboard.down('w');
            await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
            await page.keyboard.up('w');
        }
    });
}

test('choosing the saved world for a fresh visit starts on shore', async ({ page }) => {
    await launchTrout(page, 'Swim now');
    await expect(button(page, 'Dive')).toBeVisible();
    for (const action of ['Home screen', 'Choose world', 'My worlds']) {
        await button(page, action).click();
    }
    // Software rendering can hold the click through the first frame of the loaded world.
    await button(page, 'Fjordfall · 1 object').click({ timeout: 45000 });
    await expect(button(page, 'Become fish')).toBeVisible();
    await expect(button(page, 'Dive')).toBeHidden();
});

test('Home leaves room for Enter world beside camera tools on a landscape phone', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Build tools')).toBeVisible();
    await button(page, 'Enter world').click({ timeout: 5000 });
    await expect(button(page, 'Play menu')).toBeVisible();
    await goHome(page);
});

test('Home ends a private trial and Continue restores the draft', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Test as is']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Restart')).toBeVisible();
    await goHome(page);
    await expect(button(page, 'Place in world')).toBeVisible();
});

test('Home remains usable if graphics fail during Play', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Play menu')).toBeVisible();
    await page.locator('canvas').evaluate(loseGraphicsContext);
    await expect(button(page, 'Retry graphics')).toBeVisible();
    await button(page, 'Home screen').click();
    await expect(button(page, 'Continue')).toBeVisible();
});

test('a compact workshop keeps Home and the name field touch sized', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 320 });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    const name = page.getByRole('textbox', { name: 'Object name' });
    await expect(name).toBeVisible();
    expect((await name.boundingBox())?.width).toBeGreaterThanOrEqual(44);
    await button(page, 'Camera').click();
    await button(page, 'Done').click();
    await goHome(page);
});

test('Create and Play stay under the same finger after the first drawing', async ({ page }) => {
    await page.goto('/');
    const create = button(page, 'Start drawing');
    const play = button(page, 'Choose world');
    await expect(create).toBeVisible();
    const centres = await Promise.all([create, play].map((control) =>
        control.evaluate((element) => {
            const box = element.getBoundingClientRect();
            return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        })
    ));
    await create.click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Home screen').click();
    await expect(button(page, 'Continue')).toBeVisible();
    for (const [index, control] of [button(page, 'Draw new'), play].entries()) {
        expect(
            await control.evaluate(
                (element, point) => element.contains(document.elementFromPoint(point.x, point.y)),
                centres[index]
            )
        ).toBe(true);
    }
});
