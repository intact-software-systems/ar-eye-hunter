import { expect, test } from '@playwright/test';

test('temporary poses move only the selected model and expire on reopening the layout', async ({ page }, info) => {
    await page.goto('http://127.0.0.1:5718/');
    const bay = page.getByRole('button', { name: 'Vault bay' });
    await bay.click();
    const inspect = page.getByRole('combobox', { name: 'Inspect' });
    const scene = page.getByLabel('Three.js model');
    const models = page.getByRole('checkbox', { name: 'Models' });
    const x = page.getByLabel('World X (m)');
    const scale = page.getByRole('spinbutton', { name: 'Scale' });

    await models.uncheck();
    await inspect.selectOption({ label: 'PillarWestProxy' });
    const guides = await scene.screenshot();
    await models.check();
    await inspect.selectOption({ label: 'PillarWest' });
    await expect(x).toBeVisible();
    const authored = await scene.screenshot();
    const originalX = await x.inputValue();
    const bounds = await scene.getAttribute('data-bounds');

    const editedX = Number(originalX) < -4.5 ? -3.5 : -5.5;
    await x.fill(String(editedX));
    await page.getByLabel('World Y (m)').fill('1.25');
    await page.getByLabel('World Z (m)').fill('4.25');
    await page.getByLabel('Yaw (°)').fill('35');
    await scale.fill('1.4');
    await expect(page.getByText(editedX.toFixed(3) + ', 1.250, 4.250 m', { exact: true })).toBeVisible();
    await expect(page.getByText('35.0°', { exact: true })).toBeVisible();
    await expect(page.getByText('1.400', { exact: true })).toBeVisible();
    await expect.poll(async () => (await scene.screenshot()).equals(authored)).toBe(false);
    const edited = await scene.screenshot();
    await page.screenshot({ path: info.outputPath('west.png') });

    for (const invalid of ['0', '1e38']) {
        await scale.fill(invalid);
        await expect(page.getByText(/positive scale/)).toBeVisible();
        expect((await scene.screenshot()).equals(edited)).toBe(true);
    }
    await x.fill('');
    await scale.fill('2');
    expect((await scene.screenshot()).equals(edited)).toBe(true);
    await models.uncheck();
    await expect(x).toBeHidden();
    await inspect.selectOption({ label: 'PillarWestProxy' });
    expect((await scene.screenshot()).equals(guides)).toBe(true);
    await models.check();
    await inspect.selectOption({ label: 'PillarWest' });
    await expect(x).toHaveValue(String(editedX));
    await expect(scale).toHaveValue('1.4');
    expect((await scene.screenshot()).equals(edited)).toBe(true);

    await x.fill('-125');
    const extended = (await scene.getAttribute('data-bounds'))!.split(',').map(Number);
    expect(extended[0]).toBeLessThan(-125);
    await page.getByRole('button', { name: 'Reset placement' }).click();
    await expect(x).toHaveValue(originalX);
    await expect(scene).toHaveAttribute('data-bounds', bounds!);
    expect((await scene.screenshot()).equals(authored)).toBe(true);
    await x.fill(String(editedX));
    await page.getByRole('button', { name: 'Signal pillar' }).click();
    await expect(x).toBeHidden();
    await bay.click();
    await inspect.selectOption({ label: 'PillarWest' });
    await expect(x).toHaveValue(originalX);
    expect((await scene.screenshot()).equals(authored)).toBe(true);
});
