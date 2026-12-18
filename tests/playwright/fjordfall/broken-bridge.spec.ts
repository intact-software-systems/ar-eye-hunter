import { expect, test, type Page } from '@playwright/test';

import { button, picture, worldFile } from './studio-controls.ts';

async function deliverParcel(page: Page, hasTouch: boolean) {
    await page.goto('/');
    for (const name of ['Choose world', 'Adventures', 'The Broken Bridge']) {
        await button(page, name).click();
    }
    await picture(page, 'bridge-choices');
    if (hasTouch) {
        await button(page, 'Use starter').click();
    }
    else {
        await button(page, 'Draw something new').click();
        await page.getByLabel('New drawing blocks').click();
        await button(page, 'Use drawing').click();
    }
    await button(page, 'Start adventure').click();
    const grip = button(page, 'Grip Parcel');
    const delivered = page.getByText('Parcel delivered!');
    await grip.click({ timeout: 20000 });
    const release = button(page, 'Deliver Parcel');
    await expect(release).toBeVisible();
    await picture(page, 'bridge');
    if (hasTouch) {
        await button(page, 'Forward').hover();
        await page.mouse.down();
    }
    else {
        await page.keyboard.down('w');
    }
    try {
        await expect(page.getByText('Over the gold platform')).toBeVisible({ timeout: 18000 });
    }
    finally {
        if (hasTouch) {
            await page.mouse.up();
        }
        else {
            await page.keyboard.up('w');
        }
    }
    await expect(delivered).toBeHidden();
    await expect(button(page, 'Keep crossing')).toBeHidden();
    await release.click();
    await expect(delivered).toBeVisible();
    await picture(page, 'delivered');
    return { grip, delivered };
}

test('fly a parcel across the broken bridge, deliver and replay', async ({ page, hasTouch }) => {
    const { grip, delivered } = await deliverParcel(page, hasTouch);
    await button(page, 'Replay').click();
    await expect(grip).toBeVisible();
    await expect(delivered).toBeHidden();
});

test('keep a repaired crossing in a new village and revisit offline', async ({ page, hasTouch }) => {
    await deliverParcel(page, hasTouch);
    const keep = button(page, 'Keep crossing');
    await expect(keep).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Replay')).toBeInViewport({ ratio: 1 });
    const labelLines = await keep.evaluate((button) => {
        const label = document.createRange();
        label.selectNodeContents(button);
        return label.getClientRects().length;
    });
    expect(labelLines).toBeLessThanOrEqual(2);
    await keep.click();
    const create = button(page, 'Create Bridge Village');
    await expect(create).toBeInViewport({ ratio: 1 });
    await picture(page, 'crossing-dialog');
    await create.click();
    await expect(button(page, 'Worlds')).toBeVisible();
    await picture(page, 'village');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.name).toBe('Bridge Village');
    expect(world.terrain?.edits['0,-1,0']).toBe('Wood');
});
