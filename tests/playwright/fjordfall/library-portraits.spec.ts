import { expect, test } from '@playwright/test';

import { button } from './studio-controls.ts';

test('an empty library explains how to keep a drawing', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await button(page, 'My library').click();
    await expect(page.getByText(/Make 3D.*Worlds.*Save draft/)).toBeInViewport();
});

test('autosaved and named portraits lead the library in Worlds and Home', async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.goto('/');
    for (const name of ['Start drawing', 'Try the trout', 'Make 3D']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('img', { name: /Creation 1/ })).toBeInViewport({ ratio: 0.98 });
    await page.getByLabel('Library name', { exact: true }).fill('River');
    await button(page, 'Save draft').click();
    await expect(dialog.getByText('River', { exact: true })).toBeVisible();
    await button(page, 'New world').click();
    await expect(button(page, 'Saved')).toBeVisible();
    for (const name of ['Worlds', 'Home', 'My library']) {
        await button(page, name).click();
    }
    const portrait = dialog.getByRole('img', { name: /River/ });
    await expect(portrait).toBeInViewport({ ratio: 0.98 });
    await expect(dialog.getByText('River', { exact: true })).toBeInViewport({ ratio: 0.98 });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(portrait).toBeInViewport({ ratio: 0.98 });
    await button(page, 'Edit a copy').click();
    await expect(page.getByLabel('Object name')).toHaveValue('Creation 1');
});

test('opening a portrait reveals actions and closing it keeps keyboard focus', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.goto('/');
    for (const name of ['Start drawing', 'Try the trout', 'Make 3D']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    const dialog = page.getByRole('dialog');
    for (const name of ['River', 'Stream', 'Brook']) {
        await page.getByLabel('Library name', { exact: true }).fill(name);
        await button(page, 'Save creation').click();
        await expect(dialog.getByText(name, { exact: true })).toBeVisible();
    }
    const card = dialog.getByRole('article').filter({ hasText: 'Stream' });
    const portrait = card.getByRole('button', { name: /Show actions/ });
    await portrait.click();
    await expect(card.getByRole('button', { name: 'Place a copy' })).toBeInViewport({ ratio: 0.98 });
    await card.getByRole('button', { name: /Hide actions/ }).press('Enter');
    await expect(portrait).toBeFocused();
    await expect(portrait).toBeInViewport({ ratio: 0.98 });
    await button(page, 'Go to save options').press('Enter');
    await expect(dialog.getByRole('heading', { name: 'Save a version' })).toBeFocused();
});
