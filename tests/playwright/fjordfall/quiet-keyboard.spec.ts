import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test('keyboard and larger text leave room to back out and place a drawing', async ({ page, browserName }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await page.addStyleTag({
        content: ':root {font-size:20px} button, label, input, summary {font-size:1rem !important}'
    });
    await button(page, 'Try the trout').press('Enter');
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
    for (const category of ['Paint', 'Parts', 'Moves']) {
        await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
        await expect(button(page, category)).toBeFocused();
    }
    const bring = button(page, 'Bring into my world');
    await expect(bring).toBeInViewport({ ratio: .98 });
    await bring.press('Enter');
    await button(page, 'Air').press('Enter');
    await button(page, 'Rotate').press('Enter');
    const recover = button(page, 'Try nearby air');
    await expect(recover).toBeInViewport({ ratio: .98 });
    await recover.press('Enter');
    const keep = button(page, 'Keep here');
    await expect(keep).toBeInViewport({ ratio: .98 });
    await expect(keep).toBeEnabled();
    await keep.press('Enter');
    await expect(button(page, 'Edit tools')).toBeVisible();
    expect((await worldFile(page)).world.objects).toMatchObject([{ turns: 1, height: 4 }]);
});
