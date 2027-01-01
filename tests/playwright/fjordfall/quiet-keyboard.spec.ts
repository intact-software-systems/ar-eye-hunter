import { expect, test } from '@playwright/test';

import { addPageStyle } from '../page-headers/add-page-style.ts';
import { button, worldFile } from './studio-controls.ts';

test('keyboard and larger text leave room to back out and place a drawing', async ({ page, browserName }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await addPageStyle(page, ':root {font-size:20px} button, label, input, summary {font-size:1rem !important}');
    await button(page, 'Ideas').press('Enter');
    await button(page, 'Use starter').press('Enter');
    await button(page, 'More tools').press('Enter');
    await page.keyboard.press('Escape');
    await expect(button(page, 'More tools')).toBeFocused({ timeout: 1000 });
    await button(page, 'Make 3D').press('Enter');
    await button(page, 'Shape').press('Enter');
    const advanced = page.getByText('Advanced', { exact: true });
    await advanced.press('Enter');
    await page.goBack();
    await expect(advanced).toBeFocused({ timeout: 1000 });
    await page.keyboard.press('Escape');
    await expect(button(page, 'Shape')).toBeFocused();
    for (const category of ['Paint', 'Parts', 'Powers']) {
        await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
        await expect(button(page, category)).toBeFocused();
    }
    const preview = button(page, 'Choose spot');
    await expect(preview).toBeInViewport({ ratio: .98 });
    await preview.press('Enter');
    await button(page, 'Air').press('Enter');
    await button(page, 'Rotate').press('Enter');
    const recover = button(page, 'Try nearby air');
    await expect(recover).toBeInViewport({ ratio: .98 });
    await recover.press('Enter');
    const confirm = button(page, 'Place here');
    await expect(confirm).toBeInViewport({ ratio: .98 });
    await expect(confirm).toBeEnabled();
    await confirm.press('Enter');
    await button(page, 'Build tools').press('Enter');
    await button(page, 'Shape').press('Enter');
    const remember = page.getByRole('checkbox', { name: 'Remember Advanced' });
    for (const exit of ['Escape', 'Back']) {
        await advanced.press('Enter');
        await expect(remember).toBeVisible();
        await remember.focus();
        if (exit === 'Escape') {
            await page.keyboard.press('Escape');
        }
        else {
            await page.goBack();
        }
        await expect(remember).toBeHidden();
        await expect(advanced).toBeFocused({ timeout: 1000 });
        await expect(button(page, 'Reposition')).toBeVisible();
    }
    expect((await worldFile(page)).world.objects).toMatchObject([{ turns: 1, height: 4 }]);
});
