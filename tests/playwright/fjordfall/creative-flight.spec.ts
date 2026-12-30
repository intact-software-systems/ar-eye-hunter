import { expect, test } from '@playwright/test';
import {
    button,
    changePlaySpeed,
    picture
} from './studio-controls.ts';

test('fly above the lagoon and return to the avatar before following a fish', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Follow fish')).toBeVisible();
    const fly = button(page, 'Free flight');
    await expect(fly).toBeVisible({ timeout: 1800 });
    await fly.click();
    await expect(button(page, 'Follow fish')).toBeHidden();
    await expect(button(page, 'Camera')).toBeHidden();
    const up = button(page, 'Ascend');
    const height = page.getByLabel('Flight height');
    await up.hover();
    await page.mouse.down();
    await expect(height).toHaveText(/^(?:[7-9]|[1-9]\d+) m$/);
    await page.mouse.up();
    await page.mouse.move(180, 280);
    await page.mouse.down();
    await page.mouse.move(180, 410);
    await page.mouse.up();
    await picture(page, 'creative-flight');
    await page.keyboard.down('q');
    await expect(height).toHaveText(/^[0-3] m$/);
    await page.mouse.move(180, 410);
    await page.mouse.down();
    await page.mouse.move(180, 280);
    await page.mouse.up();
    await page.keyboard.down('w');
    await expect(height).toContainText('Underwater');
    await page.keyboard.up('w');
    await page.keyboard.up('q');
    await expect(height).toHaveText(/^Underwater · [0-9]+\.[0-9] m deep$/, { timeout: 1200 });
    await picture(page, 'dive');
    const depth = await height.innerText();
    await changePlaySpeed(page, '0');
    await expect(page.getByText(depth, { exact: true })).toBeVisible({ timeout: 1200 });
    await button(page, 'Resume').click();
    await expect(height).toHaveText(depth);
    await button(page, 'Return to avatar').click();
    await expect(button(page, 'Camera')).toBeVisible();
    await button(page, 'Follow fish').click();
    await expect(fly).toBeHidden();
    await button(page, 'Return to shore').click();
    await fly.click();
    await button(page, 'Play menu').click();
    await button(page, 'Reset').click();
    await expect(fly).toBeVisible();
    await expect(up).toBeHidden();
});
