import { expect, test } from '@playwright/test';

import { button, drawSquare, picture, worldFile } from './studio-controls.ts';

test('a curious friend notices an invention but leaves it alone', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // Meet in portrait so the camera steps back enough to include both creations after rotation.
    await page.setViewportSize({ width: 390, height: 844 });
    await drawSquare(page);
    for (const name of ['Make 3D', 'Parts', 'Combine']) {
        await button(page, name).click();
    }
    await page.getByLabel('Copy from').selectOption({ label: 'Wing · Kit' });
    for (const name of ['Attach part', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    const [original] = (await worldFile(page)).world.objects;
    await button(page, 'Close').click();
    await button(page, 'Build tools').click();
    await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Make a friend',
            'Here · Fjordfall'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'My companion')).toBeVisible();
    const landscape = page.getByLabel('Fjordfall landscape');
    await page.setViewportSize({ width: 844, height: 390 });
    await picture(page, 'meet');
    const noticed = 'Your companion noticed ' + original.name;
    await expect(landscape).toHaveAccessibleDescription(noticed, { timeout: 15000 });
    await expect(page.getByText('Come see ' + original.name, { exact: true })).toBeVisible({ timeout: 1200 });
    await picture(page, 'notice');
    await page.keyboard.down('w');
    await expect(landscape).not.toHaveAccessibleDescription(noticed, { timeout: 1200 });
    await expect(page.getByText('Come see ' + original.name, { exact: true })).toHaveCount(0);
    await page.keyboard.up('w');
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world.objects.find((item) => item.id === original.id)).toEqual(original);
});
