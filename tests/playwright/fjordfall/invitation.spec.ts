import { expect, test } from '@playwright/test';
import { button, picture } from './studio-controls.ts';

test('explain host presets, keep joiners out of host settings and restore the choice', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await button(page, 'Together').click();
    const preset = page.getByLabel('Invitation preset');
    await expect(preset).toHaveValue('Build together');
    await preset.selectOption('Play together');
    await expect(page.getByText(/Friends can play and drive/)).toBeVisible();
    await preset.selectOption('View only');
    await expect(page.getByText(/Friends can look around/)).toBeVisible();
    expect((await preset.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await picture(page, 'invitation');
    const code = page.getByLabel('Room code');
    await code.fill('sample');
    await expect(preset).toHaveCount(0);
    await expect(button(page, 'Join room')).toBeVisible();
    await code.clear();
    await expect(preset).toHaveValue('View only');
    await expect(button(page, 'Share copy')).toBeVisible();
});
