import { expect, test, type Page } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

async function inspectExplorer(page: Page) {
    const dialog = page.getByRole('dialog', { name: 'My explorer' });
    const clipped = await dialog.evaluate((panel) => {
        const controls = Array.from(panel.querySelectorAll('button,select'));
        const bounds = panel.getBoundingClientRect();
        return controls.filter((control) => {
            const rect = control.getBoundingClientRect();
            return rect.bottom > bounds.bottom || rect.right > bounds.right || rect.top < bounds.top ||
                rect.left < bounds.left || rect.height < 44 ||
                (control instanceof HTMLSelectElement && rect.width < control.parentElement!.clientWidth - 1);
        }).map((control) => control.getAttribute('aria-label') ?? control.textContent);
    });
    expect.soft(clipped).toEqual([]);
    const turn = (await button(page, 'Turn right').boundingBox())!;
    const walk = (await button(page, 'Walk').boundingBox())!;
    expect.soft(turn.y + turn.height).toBeLessThanOrEqual(walk.y);
}

test('try a fox, turn it around and keep my own explorer offline', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const open = button(page, 'My explorer');
    await expect(open).toBeVisible();
    const initialSize = page.viewportSize()!;
    const tools = page.getByRole('navigation', { name: 'Fjordfall tools' });
    for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
        await picture(page, 'home-' + width);
        const rows = await tools.getByRole('button').evaluateAll((buttons) =>
            buttons.map((button) => button.getBoundingClientRect().top)
        );
        expect(new Set(rows).size).toBe(1);
        await expect(open.getByText('Me', { exact: true })).toBeVisible({ timeout: 1500 });
    }
    await page.setViewportSize(initialSize);
    await open.click();
    const preview = page.getByLabel('Explorer preview');
    await expect(preview).toBeVisible();
    await inspectExplorer(page);
    const initial = await preview.screenshot();
    await button(page, 'Fox').click();
    await expect.poll(async () => initial.equals(await preview.screenshot())).toBe(false);
    await button(page, 'Cancel').click();
    await open.click();
    const face = page.getByRole('combobox', { name: 'Face' });
    await expect(face).toHaveValue('Smile');
    for (const look of ['Robot', 'Diver', 'Fox']) {
        await button(page, look).click();
        await picture(page, 'look-' + look);
    }
    await expect(face).toHaveValue('Fox');
    await page.getByRole('combobox', { name: 'Coat' }).selectOption('Gold');
    await expect(page.getByRole('img', { name: 'Gold coat' })).toHaveCSS('background-color', 'rgb(242, 163, 34)', {
        timeout: 1500
    });
    const front = await preview.screenshot();
    await button(page, 'Turn right').click();
    await expect.poll(async () => front.equals(await preview.screenshot())).toBe(false);
    const save = button(page, 'Keep explorer');
    for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(size);
        await picture(page, 'explorer-' + size.width);
        await inspectExplorer(page);
        for (const control of [preview, save, face, page.getByRole('combobox', { name: 'Movement' })]) {
            await expect(control).toBeInViewport({ ratio: .99 });
        }
    }
    await save.click();
    const status = page.getByRole('dialog', { name: 'My explorer' }).getByRole('status');
    await expect(status).toHaveText('Explorer saved on this device.');
    await expect(save).toBeDisabled();
    await button(page, 'Robot').click();
    await expect(save).toBeEnabled();
    await expect(status).toHaveText(/unsaved/i, { timeout: 1500 });
    await button(page, 'Cancel').click();
    await open.click();
    await expect(status).toHaveText('Tap Camera in play to see yourself.');
    await expect(face).toHaveValue('Fox');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    await open.click();
    await expect(face).toHaveValue('Fox');
    await expect(page.getByRole('combobox', { name: 'Coat' })).toHaveValue('Gold');
});

test('short landscape Me keeps all selectors finger sized', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.goto('/');
    await button(page, 'My explorer').click();
    await inspectExplorer(page);
});
