import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    drawDragon,
    picture,
    worldFile
} from './studio-controls.ts';

async function editDragonWing(page: Page) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await drawDragon(page);
    for (const name of ['Make 3D', 'Parts', 'Find pairs', 'Try flapping', 'Keep flight', 'Powers', 'Animate']) {
        await button(page, name).click();
    }
    await page.getByLabel('Animate target').selectOption({ label: 'Left wing' });
}

test('make a dragon wing follow turns without replacing the other wing', async ({ page, context }) => {
    await editDragonWing(page);
    const follow = button(page, 'Follow turns');
    await expect(follow).toBeHidden();
    await button(page, 'Remove clip').click();
    await expect(follow).toBeVisible({ timeout: 2500 });
    await follow.click();
    const model = page.getByLabel('Creation workshop');
    await button(page, 'Preview left').click();
    const left = await model.screenshot();
    await button(page, 'Preview right').click();
    await expect.poll(async () => left.equals(await model.screenshot())).toBe(false);
    await picture(page, 'turn-right');
    await button(page, 'Straight').click();
    await button(page, 'Cancel').click();
    await follow.click();
    await button(page, 'Keep turn').click();
    const stop = button(page, 'Stop following');
    await expect(stop).toBeVisible();
    await button(page, 'Undo').click();
    await expect(follow).toBeVisible();
    await button(page, 'Redo').click();
    await expect(stop).toBeVisible();
    const spring = page.getByLabel('Spring stiffness');
    await spring.selectOption('Soft');
    await stop.click();
    await expect(spring).toBeHidden();
    await button(page, 'Undo').click();
    await expect(spring).toHaveValue('Soft');
    await spring.selectOption('Firm');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const dragon = (await worldFile(page)).world.objects[0];
    const [wing, other] = dragon.parts!;
    expect(wing).toMatchObject({ name: 'Left wing', axis: 'y', ability: 'Follow turns', stiffness: 'Firm' });
    expect(wing.clip).toBeUndefined();
    expect(other).toMatchObject({ name: 'Right wing', clip: { name: 'Flap' } });
});

test('teach the left dragon wing a joint dance and keep its twin flapping', async ({ page }) => {
    await editDragonWing(page);
    await button(page, 'Teach a joint').click();
    const surface = page.getByLabel('Motion surface');
    await expect(surface).toBeVisible();
    const box = (await surface.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 60, y, { steps: 12 });
    await page.mouse.move(x + 60, y, { steps: 18 });
    await page.mouse.up();
    const original = page.viewportSize()!;
    for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(size);
        await picture(page, 'review-' + size.width);
        for (const name of ['Replay recording', 'Keep recording', 'Discard recording']) {
            await expect.soft(button(page, name), name + ' at ' + size.width).toBeInViewport({
                ratio: .99,
                timeout: 1000
            });
        }
    }
    await page.setViewportSize(original);
    await button(page, 'Recording speed').click({ timeout: 2500 });
    await expect(button(page, 'Recording speed')).toContainText('Slow');
    await button(page, 'Recording speed').click();
    await expect(button(page, 'Recording speed')).toContainText('Quick');
    await button(page, 'Replay recording').click();
    await picture(page, 'wing-dance');
    await button(page, 'Keep recording').click();
    await expect(button(page, 'Replace Flap')).toBeVisible();
    await button(page, 'Replace Flap').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const dragon = (await worldFile(page)).world.objects[0];
    const [left, right] = dragon.parts!;
    expect(right).toMatchObject({ name: 'Right wing', clip: { name: 'Flap' } });
    expect(left).toMatchObject({
        name: 'Left wing',
        axis: 'z',
        ability: 'Automatic',
        clip: { name: 'Joint dance', loop: true, speed: 1.5 }
    });
    // The two hinges meet opposite edges of the 20-pixel body on the same row and depth.
    expect(left.pivot).toBe(right.pivot - 21);
    const { keys } = left.clip!;
    const angles = keys.map((key) => key.rotation[2]);
    expect(Math.min(...angles)).toBeLessThan(0);
    expect(Math.max(...angles)).toBeGreaterThan(0);
    for (const key of keys) {
        expect(key.translation).toEqual([0, 0, 0]);
    }
});
