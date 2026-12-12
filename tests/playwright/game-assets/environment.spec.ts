import { expect, test } from '@playwright/test';

test('compare authored daylight and interior colours on one stationary rig', async ({ page }) => {
    await page.goto('http://127.0.0.1:5718/');
    const canvas = page.getByLabel('Three.js model');
    await expect(canvas).toHaveAttribute('data-bounds', /.+/);
    const light = page.getByRole('combobox', { name: 'Lighting', exact: true });
    await expect(light.getByRole('option', { name: 'Arena lanes', exact: true })).toHaveCount(1);
    const original = await canvas.screenshot();
    await light.selectOption({ label: 'Arena lanes' });
    const arena = await canvas.screenshot();
    expect(arena.equals(original)).toBe(false);
    await light.selectOption({ label: 'Vault bay' });
    const vault = await canvas.screenshot();
    expect(vault.equals(arena)).toBe(false);
    await light.selectOption({ label: 'Studio' });
    await expect.poll(async () => (await canvas.screenshot()).equals(original)).toBe(true);
});
