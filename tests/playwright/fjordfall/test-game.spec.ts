import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

import { button, worldFile } from './studio-controls.ts';

test('test a reordered course and resume the exact quest edit with history intact', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Build', 'Games', 'Rescue']) {
        await button(page, name).click();
    }
    const start = button(page, 'Test game');
    await expect(start).toBeInViewport();
    const first = page.getByRole('list', { name: 'Quest steps' }).getByRole('listitem').first();
    await expect(first).toBeInViewport();
    await button(page, 'Move Safe bank earlier').click();
    await expect(first).toContainText('Safe bank');
    const before = await readFile((await worldFile(page)).file, 'utf8');
    await button(page, 'Close').click();
    await start.click();
    await expect(page.getByText(/Quest 0 \/ 3 · Reach Safe bank/)).toBeVisible();
    await expect(button(page, 'Keep ability')).toHaveCount(0);
    await button(page, 'Edit world').click();
    await expect(first).toBeInViewport();
    expect(await first.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    expect(await readFile((await worldFile(page)).file, 'utf8')).toBe(before);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    await expect(first).toContainText('Stranded trout');
    const dialogue = page.getByLabel('Stranded trout dialogue');
    await dialogue.fill('Over here!');
    await start.click();
    await expect(page.getByText(/Stranded trout says “Over here!”/)).toBeVisible();
    await page.keyboard.down('w');
    try {
        // Walking can pass the next gate in under 400 ms, between default visibility retries.
        const firstStep = page.getByText(/Quest 1 \/ 3/);
        await expect.poll(() => firstStep.isVisible(), {
            message: 'Quest 1 / 3 is visible before reaching Safe bank',
            intervals: [50],
            timeout: 18000
        }).toBe(true);
    }
    finally {
        await page.keyboard.up('w');
    }
    await button(page, 'Reset').click();
    await expect(page.getByText(/Quest 0 \/ 3/)).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(dialogue).toBeInViewport();
    await expect(dialogue).toBeFocused();
    await button(page, 'Undo').click();
    await expect(dialogue).not.toHaveValue('Over here!');
    await button(page, 'Redo').click();
    await expect(dialogue).toHaveValue('Over here!');
});

test('the short landscape tray shows the course, first step and template shortcut', async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.goto('/#studio');
    for (const name of ['More tools', 'Build', 'Games', 'Rescue']) {
        await button(page, name).click();
    }
    await expect(page.getByText('Stranded trout · Collect')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Test game')).toBeInViewport({ ratio: 1 });
    await button(page, 'Templates').click();
    await expect(button(page, 'Race')).toBeInViewport();
    page.once('dialog', (dialog) => dialog.dismiss());
    await button(page, 'Race').click();
    await expect(page.getByLabel('Ordered quest')).toBeChecked();
});
