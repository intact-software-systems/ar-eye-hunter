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

for (const stage of ['Create', 'Placement']) {
    test(stage + ' cancels a proposed switch before leaving Powers and restores keyboard focus', async ({ page }) => {
        await page.goto('/#studio');
        for (const name of ['Try the trout', 'Make 3D', 'Powers', 'Drive']) {
            await button(page, name).click();
        }
        if (stage === 'Placement') {
            await button(page, 'Bring into my world').click();
            await button(page, 'Powers').click();
        }
        const swim = button(page, 'Swim');
        const question = page.getByRole('group', { name: 'Change movement' });
        for (const exit of ['Back one stage', 'Browser Back', 'Escape', 'Back']) {
            await swim.press('Enter');
            await expect(button(page, 'Switch to Swim')).toBeVisible();
            await expect(question.getByRole('button', { name: 'Back' })).toBeFocused();
            if (exit === 'Browser Back') {
                await page.goBack();
            }
            else if (exit === 'Escape') {
                await page.keyboard.press('Escape');
            }
            else {
                await button(page, exit).click();
            }
            await expect(question).toBeHidden();
            await expect(button(page, 'Drive')).toHaveAttribute('aria-pressed', 'true', { timeout: 2000 });
            await expect(swim).toBeFocused({ timeout: 2000 });
        }
        await button(page, 'Back one stage').click();
        await expect(swim).toBeHidden();
        await button(page, 'Powers').click();
        await expect(button(page, 'Drive')).toHaveAttribute('aria-pressed', 'true');
        await expect(button(page, 'Switch to Swim')).toBeHidden();
    });
}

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
