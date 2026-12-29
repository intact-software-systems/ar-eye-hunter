import { expect, test } from '@playwright/test';

import { button } from './studio-controls.ts';

test('find postcards from Home, take a photo and return to the saved picture offline', async ({ page, context }) => {
    await page.goto('/');
    await button(page, 'My library').click();
    const postcards = button(page, 'Postcards');
    await expect(postcards).toBeInViewport({ ratio: 1, timeout: 2500 });
    await postcards.click();
    await expect(page.getByText('No postcards yet.')).toBeVisible();
    await expect(page.getByText(/Only in this browser/)).toBeVisible();
    await button(page, 'Open Play').click();
    await button(page, 'Play menu').click();
    await button(page, 'Photo mode').click();
    await button(page, 'Save to album').click();
    await button(page, 'Back to editing').click();
    await button(page, 'Save to album').click();
    await button(page, 'Back to editing').click();
    await button(page, 'Back to menu').click();
    await button(page, 'Close').click();
    await button(page, 'Home screen').click();
    await context.setOffline(true);
    await button(page, 'My library').click();
    await postcards.click();
    await expect(button(page, 'Add to story')).toBeVisible();
    await button(page, 'Before and after').click();
    await button(page, 'Cancel').click();
    await expect(page.getByText('1 / 2')).toBeVisible();
    await button(page, 'Before and after').click();
    await button(page, 'Save pair').click();
    await expect(page.getByText('1 / 3')).toBeVisible();
    await button(page, 'Delete postcard').click();
    await button(page, 'Confirm delete').click();
    await expect(page.getByText('1 / 2')).toBeVisible();
    await button(page, 'Back to library').click();
    await expect(postcards).toBeFocused();
    await postcards.click();
    await button(page, 'Play current world').click();
    await expect(button(page, 'Play menu')).toBeVisible();
});

for (const pause of [true, false]) {
    test('album visible in short landscape, pause first ' + pause, async ({ page }) => {
        await page.setViewportSize({ width: 480, height: 320 });
        await page.goto('/');
        await button(page, 'Choose world').click();
        await button(page, 'Grasslands').click();
        await button(page, 'Play menu').click();
        if (pause) {
            await button(page, 'Pause').click();
        }
        await button(page, 'Photo mode').click();
        await expect(button(page, 'Save to album')).toBeInViewport({ ratio: 1, timeout: 2500 });
        await expect(button(page, 'My Fjordfall Album')).toBeInViewport({ ratio: 1 });
        await expect(button(page, 'Save PNG')).toBeInViewport({ ratio: 1 });
    });
}

test('opening Play from the empty album keeps a gripped parcel', async ({ page }) => {
    await page.goto('/');
    for (
        const step of [
            'Choose world',
            'The Broken Bridge by plane',
            'Grip Parcel',
            'Home screen',
            'My library',
            'Postcards'
        ]
    ) {
        await button(page, step).click();
    }
    await expect(button(page, 'Back to library')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(button(page, 'Postcards')).toBeFocused();
    await button(page, 'Postcards').click();
    await button(page, 'Open Play').click();
    await expect(button(page, 'Deliver Parcel')).toBeVisible();
});

test('visiting Play through the editor album keeps a working drawing', async ({ page }) => {
    await page.goto('/');
    for (const step of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Saved', 'Postcards', 'Open Play']) {
        await button(page, step).click();
    }
    await button(page, 'Edit world').click();
    await button(page, 'Create').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
});
