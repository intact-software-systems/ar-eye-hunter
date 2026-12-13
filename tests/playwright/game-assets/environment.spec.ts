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
    const reflections = page.getByLabel('Reflections');
    await reflections.check();
    await expect.poll(async () => (await canvas.screenshot()).equals(vault)).toBe(false);
    await reflections.uncheck();
    await expect.poll(async () => (await canvas.screenshot()).equals(vault)).toBe(true);
    await light.selectOption({ label: 'Studio' });
    await expect.poll(async () => (await canvas.screenshot()).equals(original)).toBe(true);
});

test('restore neutral lighting after inspecting a game palette on Ultra', async ({ page }) => {
    await page.goto('http://127.0.0.1:5718/pose.html');
    await page.getByRole('button', { name: 'Pause' }).click();
    const canvas = page.getByLabel('Game pose');
    await page.getByLabel('Quality').selectOption('ultra');
    await expect(canvas).toHaveAttribute('data-level', '0');
    const neutral = await canvas.screenshot();
    const light = page.getByLabel('Lighting');
    await light.selectOption({ label: 'Vault bay' });
    await expect.poll(async () => (await canvas.screenshot()).equals(neutral)).toBe(false);
    await light.selectOption({ label: 'Studio' });
    await expect.poll(async () => (await canvas.screenshot()).equals(neutral)).toBe(true);
});
