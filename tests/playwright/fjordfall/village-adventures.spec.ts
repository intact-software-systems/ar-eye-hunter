import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';
test('village hints stay optional and the flooded street is found on foot', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Little Fjord Village').click();
    await button(page, 'Play menu').click();
    await page.getByText('Village hints', { exact: true }).click({ timeout: 2500 });
    await expect(page.getByText(/bell near the giant/)).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.down('w');
    try {
        await expect(page.getByText(/street is flooded/)).toBeVisible({ timeout: 6000 });
    }
    finally {
        await page.keyboard.up('w');
    }
    await button(page, 'Home screen').click();
    await expect(button(page, 'Choose world')).toBeVisible();
});

test('make a celebration after repairing the crossing and keep a separate playable copy', async ({ page }) => {
    await page.goto('/');
    async function tap(...labels: string[]) {
        for (const label of labels) {
            await button(page, label).click();
        }
    }
    await tap('Choose world', 'Little Fjord Village', 'Quick build');
    await page.getByText('Village', { exact: true }).click();
    await tap('Lay a pine plank');
    await expect(button(page, 'Saved')).toBeVisible();
    await tap('Games', 'Open adventures');
    await button(page, 'Village celebration').click({ timeout: 2500 });
    await expect(page.getByLabel('Song ending')).toHaveValue('The market sings');
    await tap('Rehearse adventure');
    await tap('Edit world', 'Save challenge copy');
    await expect(button(page, 'Saved')).toBeVisible();
    const copy = (await worldFile(page)).world;
    expect(copy.name).toBe('Village challenge');
    expect(copy.game?.outcome).toBe('The Festival of Dragons');
    await page.getByRole('button', { name: /^Little Fjord Village ·/ }).click();
    const original = (await worldFile(page)).world;
    expect(original.id).not.toBe(copy.id);
    expect(original.game).toBeUndefined();
    expect(original.objects).toEqual(copy.objects);
});
