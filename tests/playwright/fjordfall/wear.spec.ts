import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    picture
} from './studio-controls.ts';

test('try wearing my boot drawing and keep it on my explorer offline', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    await expect(page.getByText('Draft saved', { exact: true })).toBeVisible();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    const open = button(page, 'My explorer');
    await open.click();
    const wear = button(page, 'Wear');
    await wear.click();
    const drawing = page.getByRole('combobox', { name: 'Drawing', exact: true });
    const boot = drawing.getByRole('option', { name: /Creation 1/ });
    await drawing.selectOption({ label: await boot.innerText() });
    const slot = page.getByRole('combobox', { name: 'Wear as' });
    const remove = button(page, 'Remove');
    const preview = page.getByLabel('Explorer preview');
    const keep = button(page, 'Keep explorer');
    for (const name of ['Badge', 'Helmet', 'Face', 'Wings', 'Cape', 'Backpack', 'Boots']) {
        await slot.selectOption(name);
        await expect(remove).toBeDisabled();
        await button(page, 'Try on').click();
        await expect(remove).toBeEnabled();
        await expect(preview).toBeInViewport({ ratio: .99 });
        await expect(keep).toBeInViewport({ ratio: .99 });
        await picture(page, 'wear-' + name);
        // Try on and Remove show the same side, so turning alone cannot satisfy this check.
        const dressed = await preview.screenshot();
        await remove.click();
        await expect(remove).toBeDisabled();
        await expect.poll(async () => dressed.equals(await preview.screenshot()), { message: name }).toBe(false);
    }
    await button(page, 'Try on').click();
    await button(page, 'Looks').click();
    await keep.click();
    await expect(page.getByText('Explorer saved on this device.')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    await open.click();
    await wear.click();
    await slot.selectOption('Boots');
    await expect(remove).toBeEnabled();
    await remove.click();
    await expect(remove).toBeDisabled();
});
