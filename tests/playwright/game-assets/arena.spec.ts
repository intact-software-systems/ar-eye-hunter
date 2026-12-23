import { expect, test } from '@playwright/test';
import type { AdaptiveModels } from '../../../packages/game-assets/adaptive-models.ts';
import { clickArenaCanvas } from '../room-player-journey.ts';

test('the room form clears the HUD and quality switches keep the preview out of play', async ({ page }) => {
    await page.goto('./');
    const canvas = page.getByLabel('AR Eye Hunter gameplay canvas');
    await expect(canvas).toHaveAttribute('data-arena-runtime-ready', 'true');
    const ops = page.getByRole('button', { name: 'Ops', exact: true });
    if (await ops.isVisible()) {
        await ops.click();
    }
    const room = page.getByRole('region', { name: 'Arena operations' });
    const header = page.getByRole('region', { name: 'Arena status' });
    const top = await header.boundingBox();
    expect((await room.boundingBox())?.y).toBeGreaterThanOrEqual(top!.y + top!.height);
    await expect(header).toBeVisible();
    await room.getByLabel('Room reference', { exact: true }).fill('test');
    await room.getByRole('button', { name: 'Register', exact: true }).click();
    await expect(room.getByLabel('Display name')).toBeVisible();
    await page.getByRole('button', { name: 'Close Ops' }).click();
    const revision = await canvas.getAttribute('data-arena-snapshot-revision');
    const quality = page.getByLabel('Model quality');
    for (const choice of ['low', 'medium', 'high', 'ultra', 'auto']) {
        await quality.selectOption(choice);
        await expect.poll(async () => {
            const state: AdaptiveModels.Diagnostics = JSON.parse(
                await canvas.getAttribute('data-arena-models') ?? '{}'
            );
            const visible = state.placements.filter((item) => item.visible && item.level === item.wanted);
            return [
                choice === 'auto' || state.quality === choice,
                visible.some((item) => item.clip === 'Walk'),
                visible.some((item) => item.clip === 'Orbit')
            ];
        }).toEqual([true, true, true]);
        expect(await canvas.getAttribute('data-arena-snapshot-revision')).toBe(revision);
    }
    await page.getByText('Stats', { exact: true }).click();
    await expect(header.getByText('Overdrive', { exact: true })).toBeVisible();
    await page.getByText('Stats', { exact: true }).click();
    await clickArenaCanvas(canvas);
    await expect(canvas).not.toHaveAttribute('data-arena-models', /rallar-explorer/);
});

for (const control of ['Stats', 'Ops']) {
    test(`Space activates ${control} without starting a match`, async ({ page }) => {
        await page.goto('./');
        const canvas = page.getByLabel('AR Eye Hunter gameplay canvas');
        await expect(canvas).toHaveAttribute('data-arena-models', /"clip":"Walk"/);
        const revision = await canvas.getAttribute('data-arena-snapshot-revision');
        const room = page.getByRole('region', { name: 'Arena operations' });
        if (control === 'Ops') {
            await page.getByRole('button', { name: 'Close Ops' }).click();
        }
        await page.getByText(control, { exact: true }).press('Space');
        await expect(control === 'Ops' ? room : page.getByText('Overdrive', { exact: true })).toBeVisible();
        await page.getByLabel('Model quality').selectOption('low');
        await expect(canvas).toHaveAttribute('data-arena-models', /"quality":"low"/);
        expect(await canvas.getAttribute('data-arena-models')).toContain('"clip":"Walk"');
        expect(await canvas.getAttribute('data-arena-snapshot-revision')).toBe(revision);
    });
}

test.describe('landscape phone HUD', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 667, height: 320 } });

    test('the threat indicator stays visible with Stats closed', async ({ page }) => {
        await page.goto('./');
        const status = page.getByRole('region', { name: 'Arena status' });
        await expect(status.getByText('Threats', { exact: true }).first()).toBeInViewport();
        await expect(status.getByText('Overdrive', { exact: true })).toBeHidden();
        await page.getByLabel('Model quality').selectOption('low');
        await page.getByRole('button', { name: 'Ops', exact: true }).tap();
        await expect(page.getByRole('region', { name: 'Arena operations' })).toBeVisible();
    });
});
