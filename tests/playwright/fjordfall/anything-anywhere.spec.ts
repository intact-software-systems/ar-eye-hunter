import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

for (const subject of ['new drawing', 'plain resident']) {
    test('choose swimming on a ' + subject + ' without leaving the workshop', async ({ page }) => {
        await page.goto('/');
        for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
            await button(page, name).click();
        }
        if (subject === 'plain resident') {
            for (const name of ['Place in world', 'Place', 'Build tools', 'Edit creation']) {
                await button(page, name).click();
            }
            await expect(button(page, 'Apply changes')).toBeVisible();
        }
        const powers = button(page, 'Powers');
        await expect(powers).toBeInViewport({ ratio: .98, timeout: 2200 });
        await powers.click();
        for (const name of ['Stay', 'Walk', 'Crawl', 'Swim', 'Fly', 'Drive', 'Float']) {
            await expect(button(page, name)).toBeInViewport({ ratio: .98 });
        }
        await button(page, 'Swim').click();
        await expect(button(page, 'Swim')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByLabel('Creation workshop', { exact: true })).toBeVisible();
    });
}

test('tap active Swim to change a private drawing on dry land without saving a trial home', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Powers', 'Swim', 'Swim']) {
        await button(page, name).click();
    }
    const settings = page.getByRole('dialog', { name: 'Edit swimming' });
    await expect(settings).toBeVisible({ timeout: 2200 });
    await expect(settings).toContainText('Practice water');
    await button(page, 'Stay nearby').click();
    await button(page, 'Done').click();
    await expect(settings).toBeHidden();
    await button(page, 'Swim').click();
    await expect(button(page, 'Stay nearby')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Free swim').click();
    await button(page, 'Cancel').click();
    await button(page, 'Swim').click();
    await expect(button(page, 'Stay nearby')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Cancel').click();
    const { world } = await worldFile(page);
    expect(world.name).toBe('Fjordfall');
    expect(world.objects).toEqual([]);
});

test('keep effects, animation and music together below movement with a way back to the model', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Powers']) {
        await button(page, name).click();
    }
    const extras = page.getByRole('group', { name: 'More powers' });
    for (const name of ['Abilities', 'Animate', 'Make music']) {
        await expect(extras.getByRole('button', { name, exact: true })).toBeVisible({ timeout: 2000 });
    }
    await button(page, 'Animate').click();
    await expect(button(page, 'Motor')).toBeVisible();
    await button(page, 'Powers').click();
    await expect(button(page, 'Swim')).toBeInViewport({ ratio: .98 });
    await button(page, 'Back one stage').click();
    await expect(button(page, 'Powers')).toHaveAttribute('aria-expanded', 'false');
});
