import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

async function previewRain(page: Page) {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Design your world').click();
    await page.getByLabel('Landscape type').selectOption('Archipelago');
    await button(page, 'Details').click();
    await page.getByLabel('World seed').fill('84');
    await expect.soft(
        await page.getByLabel('World seed').evaluate((seed) =>
            !!(seed.compareDocumentPosition(document.querySelector('.generation [aria-label=Sky]')!) &
                Node.DOCUMENT_POSITION_PRECEDING)
        )
    ).toBe(true);
    await page.getByLabel('Weather').selectOption('Rain');
    await expect(page.getByRole('img', { name: 'Rain sample' })).toBeInViewport({ ratio: 1, timeout: 1400 });
    await picture(page, 'rain-choice-' + page.viewportSize()?.width);
}

test('save a template, transfer the painted map and use it in a fresh world', async ({ page }) => {
    const viewport = page.viewportSize();
    if (viewport && test.info().project.name === 'phone') {
        await page.setViewportSize({ width: 844, height: 390 });
        await previewRain(page);
        await page.setViewportSize(viewport);
    }
    await previewRain(page);
    await page.getByRole('combobox', { name: 'Day cycle', exact: true }).selectOption('10');
    await expect.soft(page.getByText('Archipelago · 256 m')).toBeInViewport({ ratio: 1, timeout: 1200 });
    const vegetation = page.getByRole('slider', { name: 'Vegetation' });
    await vegetation.scrollIntoViewIfNeeded();
    await expect(vegetation).toBeInViewport({ ratio: 1 });
    await button(page, 'Draw map').click();
    await expect.soft(page.getByText('Start', { exact: true })).toBeInViewport({ ratio: 1, timeout: 1200 });
    await expect.soft(page.getByText(/arrows and Space/)).toBeInViewport({ ratio: 1, timeout: 1200 });
    await button(page, 'Hills').click();
    await page.getByLabel('Paint world map').press('Space');
    await button(page, 'Preview in 3D').click();
    await button(page, 'My templates').click({ timeout: 2500 });
    await expect(page.getByRole('dialog', { name: 'My templates' }).getByRole('img', { name: 'Archipelago landscape' }))
        .toBeInViewport({ ratio: 1, timeout: 1200 });
    await page.getByLabel('Template name').fill('Quiet harbour');
    await button(page, 'Save template').click();
    await expect(button(page, 'Use Quiet harbour')).toBeInViewport();
    await expect(page.getByRole('region', { name: 'Landscape preview', includeHidden: true })).toHaveAttribute(
        'aria-busy',
        'false',
        { timeout: 15000 }
    );
    await picture(page, 'templates');
    const download = page.waitForEvent('download');
    await button(page, 'Export Quiet harbour').click();
    const file = await (await download).path();
    await page.reload();
    await button(page, 'Choose world').click();
    await button(page, 'Design your world').click();
    await button(page, 'My templates').click();
    await button(page, 'Use Quiet harbour').click();
    await button(page, 'Undo template').click({ timeout: 1800 });
    await button(page, 'Details').click();
    await expect(page.getByLabel('World seed')).toHaveValue('7');
    await expect(page.getByRole('combobox', { name: 'Day cycle', exact: true })).toHaveValue('0');
    await expect(page.getByLabel('Landscape type')).toHaveValue('Fjordfall');
    await button(page, 'My templates').click();
    await button(page, 'Delete Quiet harbour').click();
    await button(page, 'Confirm delete').click();
    await expect(page.getByText('Template deleted.', { exact: true })).toBeVisible();
    await expect(button(page, 'Use Quiet harbour')).toHaveCount(0);
    await expect(page.getByLabel('Import template')).toBeEnabled();
    await page.getByLabel('Import template').setInputFiles(file);
    await expect(page.getByText('Preview · Quiet harbour')).toBeVisible();
    await button(page, 'Save a copy').click();
    await button(page, 'Use Quiet harbour').click();
    await expect(page.getByLabel('World seed')).toHaveValue('84');
    await expect(page.getByLabel('Landscape type')).toHaveValue('Archipelago');
    await button(page, 'Create world').click();
    const { world } = await worldFile(page);
    expect(world.terrain?.generation?.map?.relief[32 * 64 + 32]).toBe(3);
    expect(world.terrain?.weather).toBe('Rain');
    expect(world.terrain?.dayCycleMinutes).toBe(10);
});
