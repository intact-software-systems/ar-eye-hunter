import { expect, test } from '@playwright/test';
import { button, picture, worldFile } from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

for (const quality of ['Low', 'High']) {
    test('enter the whale and export its home offline · ' + quality, async ({ page, context }) => {
        await page.goto('/');
        await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
        await context.setOffline(true);
        await button(page, 'Choose world').click();
        await button(page, 'Secret islands').click();
        await button(page, 'Edit world').click();
        await button(page, 'Worlds').click();
        await button(page, 'Home').click();
        await expect(button(page, 'Continue')).toBeVisible();
        await page.reload();
        await button(page, 'Open Secret islands').click();
        await expect(button(page, 'Board cabin')).toBeVisible();
        await button(page, 'Edit world').click();
        await openEditorSettings(page);
        await page.getByLabel('Graphics quality').selectOption(quality);
        await button(page, 'Close').click();
        await button(page, 'Enter world').click();
        await expect(button(page, 'Edit world')).toBeVisible();
        await picture(page, 'whale-' + quality);
        await expect.poll(async () => {
            await page.keyboard.down('w');
            await page.evaluate(async () => {
                const start = performance.now();
                while (performance.now() - start < 450) {
                    await new Promise(requestAnimationFrame);
                }
            });
            await page.keyboard.up('w');
            await button(page, 'Map').click();
            const location = await page.getByRole('dialog', { name: 'Exploration map' }).getByText(/↑ North/)
                .textContent();
            await button(page, 'Back').click();
            return location;
        }, { timeout: 20000 }).toMatch(/-8, /);
        await picture(page, 'cabin-' + quality);
        await button(page, 'Edit world').click();
        const { world } = await worldFile(page);
        expect(world.objects.find((o) => o.id === 'helm')?.abilities?.destination).toBe('whale');
    });
}

test('copy a sign for a trusted visitor without its source links', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Secret islands').click();
    await button(page, 'Edit world').click();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await button(page, 'Choose world').click();
    await button(page, 'My secret route').click();
    await page.getByLabel('Sign drawing').selectOption({ index: 1 });
    await button(page, 'Make route').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects.filter((item) => item.id.startsWith('sign-'))).toHaveLength(3);
});

test('separates boarding the cabin from driving, with a labelled way back to land', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Secret islands').click();
    await expect(button(page, 'Drive whale')).toBeInViewport({ ratio: 1 });
    await button(page, 'Board cabin').click();
    await expect(page.getByText('Whale cabin', { exact: true })).toBeVisible();
    await expect(button(page, 'Return to shore')).toBeInViewport({ ratio: 1 });
    await button(page, 'Return to shore').click();
    await expect(button(page, 'Return to shore')).toBeHidden();
    await button(page, 'Edit world').click();
    await button(page, 'Enter world').click();
    await button(page, 'Drive whale').click();
    await expect(button(page, 'Gas')).toBeVisible();
});
