import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';

test('build a village crossing, undo it and inspect the surviving deck offline', async ({ page, context }) => {
    await page.goto('/');
    for (const name of ['Choose world', 'Little Fjord Village', 'Quick build']) {
        await button(page, name).click();
    }
    await page.getByText('Village', { exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: /Cover the water/ })).toBeVisible();
    await button(page, 'Lay a pine plank').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Resume play').click();
    await button(page, 'Quick build').click();
    await page.getByText('Village', { exact: true }).click();
    await expect(page.getByText('The basket can reach the market.')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects.some((item) => item.name === 'Pine plank')).toBe(true);
});

test('Pip delivers before a market preview, decline, rearrange and undo after an offline return', async ({ page, context }) => {
    await page.goto('/');
    async function tap(...names: string[]) {
        for (const name of names) {
            await button(page, name).click();
        }
    }
    async function openVillage() {
        await tap('Quick build');
        await page.getByText('Village', { exact: true }).click();
    }
    await tap('Choose world', 'Little Fjord Village');
    await openVillage();
    await tap('Lay a pine plank');
    await expect(button(page, 'Saved')).toBeVisible();
    await tap('Resume play');
    await expect.poll(async () => {
        await openVillage();
        const ready = await button(page, 'Preview market').isVisible();
        if (!ready) {
            await tap('Back');
        }
        return ready;
    }, { timeout: 35000, intervals: [1500] }).toBe(true);
    await tap('Preview market', 'Decline', 'Preview market', 'Swap stalls', 'Keep stalls');
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await tap('Enter world');
    await openVillage();
    await tap('Undo market');
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects.some((item) => item.name === 'Apple stall')).toBe(false);
    expect(world.objects.some((item) => item.name === 'Pine plank')).toBe(true);
});

test('open a working harbour and invite Pip for tea', async ({ page }) => {
    await page.goto('/');
    async function tap(...names: string[]) {
        for (const name of names) {
            await button(page, name).click();
        }
    }
    async function openVillage() {
        await tap('Quick build');
        await page.getByText('Village', { exact: true }).click();
    }
    await tap('Choose world', 'Little Fjord Village');
    await openVillage();
    await tap('Lay a pine plank');
    await expect(button(page, 'Saved')).toBeVisible();
    await tap('Resume play');
    await openVillage();
    await tap('Add café, cart and harbour switch');
    await expect(button(page, 'Saved')).toBeVisible();
    await tap('Resume play');
    const invite = button(page, 'Invite Pip');
    await invite.press('Enter');
    await expect(button(page, 'Meet at Café table')).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('dialog', { name: 'Invite Pip' })).toBeHidden();
    await expect(invite).toBeFocused();
    await expect(page).toHaveURL('/#studio');
    await tap('Invite Pip');
    await expect(button(page, 'Meet at Café table')).toHaveAttribute('aria-pressed', 'false');
    await tap('Meet at Café table');
    await expect(button(page, 'Quick build')).toBeVisible();
});
