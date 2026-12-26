import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';
test('audition movement on one flight and save the last choice without physics changes', async ({ page }) => {
    await page.goto('/#studio');
    for (const action of ['Try the trout', 'More tools', 'Animate', 'Fly']) {
        await button(page, action).click();
    }
    const picker = page.getByLabel('Ride feel');
    await expect(picker).toBeVisible();
    for (const style of ['Gentle', 'Bouncy', 'Heavy', 'Sneaky', 'Silly', 'Graceful']) {
        await picker.selectOption(style);
        await expect(picker).toHaveValue(style);
    }
    for (const action of ['Choose world', 'Fjordfall · 0 objects', 'Take flight', 'Edit world']) {
        await button(page, action).click();
    }
    const [copy] = (await worldFile(page)).world.objects;
    expect(copy.rideFeel).toBe('Graceful');
    expect(copy.physics).toBeUndefined();
});
