import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';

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
    await expect(page.getByText('Grip → Fly → Deliver')).toBeVisible({ timeout: 2000 });
    const conversion = page.getByText(/A flying gripper replaces/);
    await expect(conversion).toBeHidden();
    await page.getByText('What changes on my copy?').click();
    await expect(conversion).toBeVisible();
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
    await page.setViewportSize({ width: 390, height: 844 });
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
    await expect(page.getByRole('status').filter({ hasText: /Lives here|Away from home/ })).toBeHidden();
    await keep.click();
    const create = button(page, 'Create Bridge Village');
    await expect(create).toBeInViewport({ ratio: 1 });
    const invitation = page.getByText(/build your first house/i);
    await expect(invitation).toBeInViewport({ ratio: 1 });
    await picture(page, 'crossing-dialog');
    await create.click();
    await expect(button(page, 'Worlds')).toBeVisible();
    await expect(invitation).toBeHidden({ timeout: 500 });
    await expect.poll(async () => {
        // The last chunk fills in the right bank. Wait for water on both sides of the wood.
        const bytes = await page.screenshot({ clip: { x: 90, y: 70, width: 210, height: 228 } });
        const pixels = await sharp(bytes).removeAlpha().raw().toBuffer();
        let gold = 0;
        let left = 0;
        let right = 0;
        for (let offset = 0; offset < pixels.length; offset += 3) {
            const x = offset / 3 % 210;
            const r = pixels[offset], g = pixels[offset + 1], b = pixels[offset + 2];
            if (r > 175 && r > g + 35 && g > b + 65) {
                gold++;
            }
            if (g > r + 60 && b > r + 45) {
                if (x < 34) {
                    left++;
                }
                if (x > 175) {
                    right++;
                }
            }
        }
        return Math.min(gold / 300, left / 500, right / 500);
    }, { timeout: 8000 }).toBeGreaterThan(1);
    await picture(page, 'village');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.name).toBe('Bridge Village');
    expect(world.objects.map((item) => item.name)).toContain('Gold arch');
    expect(world.terrain?.edits['0,-1,0']).toBe('Wood');
});

test('keep a lifting bridge and its boat as an editable harbour', async ({ page, hasTouch }) => {
    await deliverParcel(page, hasTouch);
    await button(page, 'Keep crossing').click();
    await button(page, 'Create Story Harbour').click({ timeout: 2500 });
    await expect(button(page, 'Worlds')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.name).toBe('Story Harbour');
    expect(world.objects.map((o) => o.name)).toContain('Mail boat');
});
