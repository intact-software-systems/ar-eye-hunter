import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    place,
    worldFile
} from './studio-controls.ts';

test('build a motor on a drawing, change it to a hinge and undo that change', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Powers', 'Animate', 'Motor']) {
        await button(page, name).click();
    }
    await page.getByLabel('Turn around').selectOption('z');
    await page.getByLabel('Revolutions per minute').selectOption('60');
    await button(page, 'Reverse direction').click();
    await picture(page, 'motor');
    for (
        const name of [
            'Fit motor',
            'Preview clip',
            'Stop preview',
            'Hinge',
            'Fit hinge',
            'Undo',
            'Place in world',
            'Place'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects[0].parts).toMatchObject([{
        whole: true,
        axis: 'z',
        ability: 'Manual',
        clip: { name: 'Motor', loop: true, duration: 1, keys: [{ rotation: [0, 0, 0] }, { rotation: [0, 0, -360] }] }
    }]);
});

test('wire a hinge and motor together and use the switch after reopening the world', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Powers', 'Animate', 'Motor', 'Fit motor', 'Parts']) {
        await button(page, name).click();
    }
    await page.getByLabel('Select painted columns').click();
    await page.getByLabel('Part name').fill('Hatch');
    for (
        const name of ['Create part', 'Hinge', 'Fit hinge', 'Powers', 'Abilities', 'Advanced rules · 0', 'Add switch']
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Connect switch')).toBeDisabled();
    await page.getByRole('checkbox', { name: /Hatch/ }).check();
    await page.getByRole('checkbox', { name: /Whole creation/ }).check();
    await picture(page, 'connections');
    await button(page, 'Connect switch').click();
    await expect(page.getByText(/When I interact, toggle/)).toBeVisible();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await page.setViewportSize({ width: 320, height: 480 });
    await button(page, 'Creation 1').click();
    const hinge = 'Switch Creation 1 to Creation 1 · Hatch · Hinge';
    const motor = 'Switch Creation 1 to Creation 1 · Whole creation · Motor';
    await expect(button(page, motor)).toBeInViewport({ ratio: .98 });
    await button(page, hinge).click();
    await expect(button(page, hinge)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('img', { name: hinge })).toBeVisible();
    await picture(page, 'hinge');
    await button(page, motor).click();
    await expect(page.getByRole('img', { name: motor })).toBeVisible();
    await expect(button(page, hinge)).toHaveAttribute('aria-pressed', 'false');
    await picture(page, 'motor-link');
    for (
        const marker of [
            'Trace Switch Creation 1',
            'Trace Creation 1 · Whole creation · Motor'
        ]
    ) {
        await button(page, 'Hide tools').click();
        await button(page, marker).click();
        await expect(button(page, motor)).toBeFocused();
        await expect(button(page, motor)).toBeInViewport({ ratio: .98 });
    }
    await button(page, 'Deselect').click();
    await button(page, 'Machines').click();
    await button(page, 'Creation 1').click();
    await expect(page.getByLabel('Animate target')).toBeVisible();
    await expect(button(page, motor)).toBeInViewport();
    await button(page, hinge).click();
    await expect(page.getByRole('img', { name: hinge })).toBeVisible();
    await button(page, 'Enter world').click();
    const trigger = button(page, 'Interact with Creation 1');
    await trigger.click();
    await expect(page.getByText('2 parts · On', { exact: true })).toBeVisible();
    await picture(page, 'on');
    await trigger.click();
    await expect(page.getByText('2 parts · Off', { exact: true })).toBeVisible();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects[0].rules[0].actions).toHaveLength(2);
});
test('turn another drawing on and off from a separate switch', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true }).click();
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Powers',
            'Animate',
            'Hinge',
            'Fit hinge',
            'Place in world',
            'Road',
            'Place',
            'Build tools',
            'Creation 1',
            'Advanced rules · 0',
            'Add switch'
        ]
    ) {
        await button(page, name).click();
    }
    await page.getByRole('checkbox', { name: /Creation 2.*Hinge/ }).check();
    await button(page, 'Connect switch').click();
    await expect(page.getByText('When I interact, toggle Whole creation on Creation 2.', { exact: true }))
        .toBeVisible();
    await button(page, 'Enter world').click();
    const lever = button(page, 'Interact with Creation 1');
    await lever.click();
    await expect(page.getByText('Creation 2 · On', { exact: true })).toBeVisible();
    await lever.click();
    await expect(page.getByText('Creation 2 · Off', { exact: true })).toBeVisible();
});
