import { expect, test } from '@playwright/test';
import { button, picture, worldFile } from './studio-controls.ts';
for (
    const [kind, action, ability] of [
        ['Bird', 'Take flight', 'Fly'],
        ['Vehicle', 'Start driving', 'Drive'],
        ['Boat', 'Set sail', 'Float'],
        ['Companion', 'Meet companion', 'Follow'],
        ['Building', 'Visit building', undefined]
    ] as const
) {
    test('launch as ' + kind + ' from a drawing', async ({ page }) => {
        await page.goto('/#studio');
        for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Launch as…', kind]) {
            await button(page, name).click({ timeout: 3500 });
        }
        const destination = kind === 'Boat' ? 'Archipelago' : 'Fjordfall · 0 objects';
        await button(page, destination).click();
        await expect(page.getByLabel(kind + ' placement preview')).toBeVisible();
        await button(page, 'Turn creation').click();
        await button(page, 'Undo placement').click();
        if (kind === 'Boat') {
            await button(page, 'Back').click();
            await button(page, destination).click();
            await page.evaluate(() =>
                new Promise<void>((resolve) => {
                    let remaining = 14;
                    function draw() {
                        if (--remaining > 0) {
                            requestAnimationFrame(draw);
                        }
                        else {
                            resolve();
                        }
                    }
                    requestAnimationFrame(draw);
                })
            );
            await picture(page, 'launch-boat');
        }
        await button(page, action).click();
        await expect(button(page, 'Edit world')).toBeVisible();
        if (ability && ability !== 'Follow') {
            await expect(button(page, 'Exit Creation 1')).toBeVisible();
        }
        if (kind === 'Bird') {
            await expect(button(page, 'Honk')).toHaveCount(0);
            await expect(button(page, 'Lights')).toHaveCount(0);
            if (test.info().project.name === 'desktop') {
                await expect(page.getByText('W/S fly · A/D steer · R ascend · Q descend')).toBeVisible({
                    timeout: 1500
                });
            }
            else {
                await expect(button(page, 'Forward')).toBeVisible();
            }
            await picture(page, 'launch-flight');
        }
        await button(page, 'Edit world').click();
        const { world } = await worldFile(page);
        expect(world.objects).toHaveLength(1);
        if (ability) {
            expect(world.objects[0].abilities?.enabled).toContain(ability);
        }
        expect(world.objects[0].turns).toBe(0);
        if (kind === 'Boat') {
            expect(world.terrain?.landscape).toBe('Archipelago');
        }
        else {
            expect(world.sketch.grid.some(Boolean)).toBe(true);
        }
    });
}

test('launch chooser rejects dry ground for boats, cancels cleanly and places once in Build', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Launch as…']) {
        await button(page, name).click();
    }
    await picture(page, 'launch-types');
    await button(page, 'Boat').click();
    await button(page, 'Fjordfall · 0 objects').click();
    await expect(page.getByRole('alert')).toContainText(/water/i);
    await button(page, 'Cancel').click();
    for (const name of ['Bring to life', 'Launch as…', 'Building', 'Fjordfall · 0 objects']) {
        await button(page, name).click();
    }
    await button(page, 'Move left').click();
    await expect(button(page, 'Undo placement')).toBeEnabled();
    await button(page, 'Place and build').click();
    await expect(page.getByRole('heading', { name: 'Objects · 1', exact: true })).toBeVisible();
    await button(page, 'Undo').click();
    await expect(page.getByRole('heading', { name: 'Objects · 0', exact: true })).toBeVisible();
    await button(page, 'Create').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
});
