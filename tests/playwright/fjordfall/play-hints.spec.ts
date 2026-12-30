import { expect, test } from '@playwright/test';

import {
    button,
    changePlaySpeed,
    place
} from './studio-controls.ts';

test('hide and restore play hints with the correct controls after switching view', async ({ page }, info) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Enter world').click();
    const show = button(page, 'Show controls');
    const hide = button(page, 'Hide controls');
    const hint = page.getByRole('note', { name: 'Movement controls' });
    if (info.project.name !== 'desktop') {
        await expect(show).toBeVisible();
        await show.click();
        await expect(hint).toBeVisible();
        expect(await hint.innerText()).toContain('stick');
    }
    else {
        await expect(hint).toBeVisible();
        expect(await hint.innerText()).toContain('WASD move');
    }
    await hide.click();
    await expect(hint).toBeHidden();
    await button(page, 'Free flight').click();
    await expect(hint).toBeHidden();
    await show.click();
    await expect(hint).toContainText(/Ascend|ascend/);
    if (info.project.name !== 'desktop') {
        await expect(hint).toContainText(/Up.*Down/, { timeout: 1500 });
    }
    await button(page, 'Return to avatar').click();
    await expect(hint).not.toContainText(/Ascend|ascend/);
    await hide.click();
    await changePlaySpeed(page, '0');
    await expect(show).toBeHidden();
    await button(page, 'Resume').click();
    await expect(show).toBeVisible();
});

test('desktop movement help follows available space until the player chooses', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'Coarse pointers start compact at every width.');
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Enter world').click();

    const hide = button(page, 'Hide controls');
    const show = button(page, 'Show controls');
    const hint = page.getByRole('note', { name: 'Movement controls' });
    const wide = { width: 1366, height: 768 };
    const compact = { width: 568, height: 320 };
    await expect(hint).toBeVisible();
    await hide.focus();
    await page.setViewportSize(compact);
    await expect(hint).toBeHidden();
    await expect(show).toBeFocused();
    await page.setViewportSize(wide);
    await expect(hide).toBeFocused();

    await hide.press('Enter');
    await page.setViewportSize(compact);
    await page.setViewportSize(wide);
    await expect(show).toBeFocused();
    await show.press('Enter');
    await page.setViewportSize(compact);
    await expect(hint).toBeVisible();
    await expect(hide).toBeFocused();
});
