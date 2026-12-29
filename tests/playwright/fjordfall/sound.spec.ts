import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    place
} from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

test('hear feedback after Make 3D and a successful release but never on a rejected drawing', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').waitFor();
    const notes = await page.evaluateHandle(() => {
        const notes: number[] = [];
        const start = OscillatorNode.prototype.start;
        OscillatorNode.prototype.start = function (when) {
            notes.push(this.frequency.value);
            start.call(this, when);
        };
        return notes;
    });
    const count = () => notes.evaluate((values) => values.length);
    await button(page, 'Make 3D').click();
    await expect(page.getByText('Draw a shape before making it 3D.')).toBeVisible();
    expect(await count()).toBe(0);
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await expect.poll(count, { timeout: 2000 }).toBeGreaterThan(0);
    for (const name of ['Bring to life', 'Swim', 'Choose world', 'Archipelago']) {
        await button(page, name).click();
    }
    const before = await count();
    await button(page, 'Release fish').click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await expect.poll(count, { timeout: 2000 }).toBeGreaterThan(before);
    await notes.dispose();
});

test('remember sound settings across Home, Play and Worlds including mute and restore', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    const sound = page.getByRole('combobox', { name: 'Sound', exact: true });
    await expect(sound).toBeEnabled({ timeout: 2000 });
    await sound.selectOption({ label: 'Game sounds only' });
    await expect(page.getByText('Sound saved on this device.')).toBeVisible();
    await picture(page, 'sound-settings');
    await button(page, 'Close').click();
    await button(page, 'Explore lagoon').click();
    const mute = button(page, 'Mute');
    await mute.click();
    await expect(mute).toHaveAttribute('aria-pressed', 'true');
    await expect(mute).toBeEnabled();
    await page.reload();
    await button(page, 'Explore lagoon').click();
    await expect(mute).toHaveAttribute('aria-pressed', 'true');
    await mute.click();
    await button(page, 'Back home').click();
    await button(page, 'Start drawing').click();
    await openEditorSettings(page);
    await expect(sound).toHaveValue('Game sounds only');
    await sound.selectOption('Muted');
    await expect(page.getByText('Sound saved on this device.')).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Enter world').click();
    await button(page, 'Play menu').click();
    await expect(mute).toHaveAttribute('aria-pressed', 'true');
});

test('auditioning an ability while muted offers an explicit way to turn sound back on', async ({ page }) => {
    await page.goto('/#studio');
    await openEditorSettings(page);
    await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Muted');
    await expect(page.getByText('Sound saved on this device.')).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Play sound').click();
    await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Chime');
    const unmute = button(page, 'Unmute and listen to Chime');
    await expect(unmute).toBeVisible({ timeout: 1500 });
    await unmute.click();
    await expect(button(page, 'Listen to Chime')).toBeVisible();
    await button(page, 'Close settings').click();
    await expect(button(page, 'Play sound')).toHaveAttribute('aria-pressed', 'false');
    await openEditorSettings(page);
    await expect(page.getByRole('combobox', { name: 'Sound', exact: true })).toHaveValue('All sounds');
});
