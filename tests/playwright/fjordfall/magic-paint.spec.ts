import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    worldFile
} from './studio-controls.ts';

async function paint(page: Page) {
    await button(page, 'Magic paint').press('Enter');
    await expect(page.getByLabel('Magic paint preview')).toBeVisible();
}

test('mix magic paints, undo together and see both finishes after a visit', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Paint').click();
    await paint(page);
    await button(page, 'Starlight').click();
    await page.getByLabel('Paint colour').selectOption({ index: 1 });
    await button(page, 'Tide').click();
    await expect(button(page, 'Keep paint')).toBeInViewport();
    await picture(page, 'magic');
    await button(page, 'Keep paint').click();
    await expect(button(page, 'Magic paint')).toBeFocused();
    await button(page, 'Undo').click();
    await paint(page);
    await expect(button(page, 'Starlight')).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Cancel').click();
    await expect(button(page, 'Magic paint')).toBeFocused();
    await button(page, 'Redo').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(Object.values(world.objects[0].surfaceEffects!).sort()).toEqual(['Lights', 'Water']);
});

test('preview a hand-drawn boot with motion off and cancel without changing it', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Paint').click();
    await paint(page);
    await expect(button(page, 'Resume preview')).toBeVisible();
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(button(page, 'Keep paint')).toBeInViewport({ ratio: 1 });
    await button(page, 'Embers').click();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Magic paint')).toBeFocused();
    await paint(page);
    await expect(button(page, 'Embers')).toHaveAttribute('aria-pressed', 'false');
    await expect(button(page, 'Keep paint')).toBeDisabled();
});

test('protect locked drawing colours in Magic paint and Surface effects', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    await button(page, 'Layers').click();
    await button(page, 'Lock layer').click();
    await button(page, 'Done').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Paint').click();
    await paint(page);
    await expect(button(page, 'Clay')).toBeDisabled({ timeout: 3000 });
    await expect(button(page, 'Tide')).toBeDisabled();
    await expect(button(page, 'Keep paint')).toBeDisabled();
    await button(page, 'Cancel').click();
    await page.getByText('Surface effects', { exact: true }).click();
    await expect(button(page, 'Lights')).toBeDisabled();
});
