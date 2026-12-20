import { expect, test } from '@playwright/test';

import { button } from './studio-controls.ts';

test('Powers names a moving platform and explains what switching removes before I decide', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'More recipes']) {
        await button(page, name).click();
    }
    await page.getByLabel('Motion recipe', { exact: true }).selectOption('Moving platform');
    await page.getByLabel('Travel distance', { exact: true }).press('Home');
    await button(page, 'Keep Moving platform').click();
    await button(page, 'Powers').click();
    const picker = page.getByRole('group', { name: 'Movement', exact: true });
    await expect.soft(picker).toContainText('Now · Move');
    await button(page, 'Swim').click();
    const question = page.getByRole('group', { name: 'Change movement' });
    await expect.soft(question).toContainText(/path.*rider/i);
    await question.getByRole('button', { name: 'Back' }).click();
    await button(page, 'Abilities').click();
    await button(page, 'Move').click();
    await expect(page.getByLabel('Allow a rider')).toBeChecked();
});

test('leaving Powers discards the proposed switch without changing the driver', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Powers', 'Drive', 'Swim']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Switch to Swim')).toBeVisible();
    await button(page, 'Back one stage').click();
    await button(page, 'Powers').click();
    await expect(button(page, 'Drive')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Switch to Swim')).toBeHidden();
});

test('switching a custom swimmer warns about its path, personality and rests before Back', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Swim']) {
        await button(page, name).click();
    }
    await page.getByLabel('Personality').selectOption('Social');
    await page.getByLabel('Rest between swims').check();
    for (
        const name of [
            'Choose world',
            'Archipelago',
            'Set swim path',
            'Add left',
            'Release fish',
            'Edit fish',
            'Powers',
            'Fly'
        ]
    ) {
        await button(page, name).click();
    }
    const question = page.getByRole('group', { name: 'Change movement' });
    await expect(question).toContainText(/swim path.*Social.*rest/i);
    await question.getByRole('button', { name: 'Back' }).click();
    await expect(button(page, 'Swim')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Personality')).toHaveValue('Social');
    await expect(page.getByLabel('Rest between swims')).toBeChecked();
});
