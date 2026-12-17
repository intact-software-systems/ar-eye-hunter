import { expect, test } from '@playwright/test';
import {
    button,
    changePlaySpeed,
    place
} from './studio-controls.ts';

test('hide and restore play hints with the correct controls after switching view', async ({ page }, info) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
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
    await button(page, 'Return to avatar').click();
    await expect(hint).not.toContainText(/Ascend|ascend/);
    await hide.click();
    await changePlaySpeed(page, '0');
    await expect(show).toBeHidden();
    await button(page, 'Resume').click();
    await expect(show).toBeVisible();
});
