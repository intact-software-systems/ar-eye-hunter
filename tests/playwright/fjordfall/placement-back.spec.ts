import { expect, test } from '@playwright/test';
import { button } from './studio-controls.ts';

for (const route of ['Escape', 'Browser Back', 'Back one stage']) {
    test(route + ' closes Advanced, then tools, then placement', async ({ page }) => {
        await page.goto('/#studio');
        for (const name of ['Try the trout', 'Make 3D', 'Bring into my world', 'More tools']) {
            await button(page, name).click();
        }
        const advanced = page.getByText('Advanced', { exact: true });
        await advanced.click();
        const height = page.getByLabel('Height (m)', { exact: true });
        await height.focus();
        async function back() {
            if (route === 'Escape') {
                await page.keyboard.press('Escape');
            }
            else if (route === 'Browser Back') {
                await page.goBack();
            }
            else {
                await button(page, route).click();
            }
        }
        await back();
        await expect(advanced).toBeFocused({ timeout: 1800 });
        await expect(height).toBeHidden();
        await back();
        await expect(button(page, 'More tools')).toBeFocused();
        await expect(button(page, 'Keep here')).toBeVisible();
        await back();
        await expect(button(page, 'Bring into my world')).toBeVisible();
    });
}
