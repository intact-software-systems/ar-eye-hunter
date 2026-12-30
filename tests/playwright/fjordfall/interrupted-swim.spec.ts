import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test('return to an interrupted swim before an explicit save, then forget it on Cancel', async ({ page, context }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Stay nearby',
            'Choose world',
            'Archipelago',
            'Turn fish'
        ]
    ) {
        await button(page, name).click();
    }
    await button(page, 'Position').click();
    const position = page.getByLabel('Release position');
    const expected = (await position.innerText()).split(' · ').slice(-2).join(' · ');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Place in water').click({ timeout: 3500 });
    await button(page, 'Position').click();
    await expect(position).toContainText(expected);
    await expect(page.getByRole('dialog')).toContainText('Stay nearby');
    await button(page, 'Next spot').click();
    await expect(position).not.toContainText('from pin', { timeout: 1000 });
    await button(page, 'Cancel').click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.reload();
    await expect(button(page, 'Play in world')).toBeEnabled();
    await button(page, 'Build').click();
    expect((await worldFile(page)).world.objects).toHaveLength(0);
});
