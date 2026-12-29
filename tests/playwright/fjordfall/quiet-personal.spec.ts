import { expect, test } from '@playwright/test';

import { destination } from './quiet-destination.ts';
import { button } from './studio-controls.ts';

test('My explorer keeps a full-height edge and returns to Home', async ({ page }) => {
    await page.goto('/');
    const explorer = button(page, 'My explorer');
    await explorer.click();
    await destination(page, 'My explorer');
    await button(page, 'Fox').click();
    await button(page, 'Cancel').click();
    await expect(explorer).toBeFocused();
});

test('my private postcards replace my library and return to its launcher', async ({ page }) => {
    await page.goto('/');
    await button(page, 'My library').click();
    await destination(page, 'My library');
    const postcards = button(page, 'Postcards');
    await postcards.click();
    await destination(page, 'My Fjordfall Album');
    await expect(page.getByText(/Only in this browser/)).toHaveText(
        'Only in this browser. Anyone using this profile can see the album. No uploads. Up to 8 postcards.'
    );
    await page.keyboard.press('Escape');
    await expect(postcards).toBeFocused();
});

test('decorate my companion’s house in the same edge panel', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Bring to life',
            'Make a friend',
            'Here · Fjordfall',
            'My companion'
        ]
    ) {
        await button(page, name).click();
    }
    await button(page, 'Decorate house').click();
    await expect(page.getByLabel('Home preview')).toBeVisible();
    await destination(page, 'My companion');
    await page.keyboard.press('Escape');
    await expect(button(page, 'Decorate house')).toBeFocused();
    await button(page, 'Close').click();
    await expect(button(page, 'My companion')).toBeVisible();
});

test('a guest starts with no pages selected and a clear way back in landscape', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'More tools').click();
    await button(page, 'Pose').click();
    await button(page, 'Save to album').click();
    await button(page, 'Add to story').click();
    await page.getByLabel('Page caption').fill('A very small island');
    await button(page, 'Save page').click();
    await button(page, 'Read story').click();
    await button(page, 'Guest copy').click();
    await page.setViewportSize({ width: 568, height: 320 });
    const include = page.getByRole('checkbox', { name: 'Include page 1' });
    await expect(include).not.toBeChecked();
    await expect(button(page, 'Download 0 pages')).toBeDisabled();
    await include.check();
    await page.screenshot({ path: test.info().outputPath('guest.png') });
    await expect(button(page, 'Download 1 page')).toBeInViewport({ ratio: 0.99 });
    await button(page, 'Back to story').click();
    await expect(page.getByText('A very small island')).toBeVisible();
});

test('Home keeps file tools together until I ask for them', async ({ page }) => {
    await page.goto('/');
    await button(page, 'My library').click();
    await expect(button(page, 'Postcards')).toBeEnabled();
    const backup = button(page, 'Back up library');
    const transfer = button(page, 'Transfer between devices');
    const files = button(page, 'Import, backup and transfer');
    await expect(backup).toBeHidden();
    await files.click();
    await expect(backup).toBeDisabled();
    await expect(transfer).toBeEnabled();
    await expect(page.getByLabel('Import library file')).toBeVisible();
    await files.press('Enter');
    await expect(transfer).toBeHidden();
    await expect(files).toBeFocused();
});
