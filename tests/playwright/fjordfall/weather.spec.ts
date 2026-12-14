import { expect, test } from '@playwright/test';
import { createTerrain } from '../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import { button, picture } from './studio-controls.ts';

for (const weather of ['Snow', 'Rain']) {
    test(weather + ' appears in frozen photos and moves only with play', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.goto('/');
        for (const name of ['Choose world', 'Design your world']) {
            await button(page, name).click();
        }
        await page.getByLabel('Landscape type').selectOption('Blank world');
        await page.getByLabel('Weather').selectOption(weather);
        for (const name of ['Create world', 'Build', 'Enter world']) {
            await button(page, name).click();
        }
        const speed = page.getByRole('combobox', { name: 'Play speed' });
        await expect(speed).toBeVisible();
        async function photo() {
            await button(page, 'Photo mode').click();
            const pixels = await page.getByLabel('Photo preview').evaluate((node: HTMLCanvasElement) => {
                const pixels = node.getContext('2d')!.getImageData(0, 0, node.width, Math.floor(node.height * .2)).data;
                let hash = 0;
                for (let i = 0; i < pixels.length; i += 4) {
                    if (pixels[i + 1] > 166 && pixels[i + 2] > 190) {
                        hash = (hash + i + pixels[i]) >>> 0;
                    }
                }
                return hash;
            });
            await button(page, 'Back to freeze').click();
            return pixels;
        }
        await picture(page, 'play-' + weather);
        await speed.selectOption('0');
        const first = await photo();
        expect(first).toBeGreaterThan(0);
        expect(await photo()).toBe(first);
        await button(page, 'Resume').click();
        await expect.poll(async () => {
            await speed.selectOption('0');
            const next = await photo();
            await button(page, 'Resume').click();
            return next !== first;
        }, { timeout: 12000 }).toBe(true);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await speed.selectOption('0');
        const still = await photo();
        await button(page, 'Resume').click();
        await speed.selectOption('0');
        expect(await photo()).toBe(still);
    });
}

test('a solid canopy shelters the walkway in a snowy photo', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    async function snowPixels(solid: boolean) {
        const name = solid ? 'Sheltered' : 'Pass through';
        const base = {
            ...createWorld(solid ? 'solid' : 'open'),
            name,
            terrain: { ...createTerrain('Blank world', 256, 7), weather: 'Snow' as const }
        };
        const grid = Array<number>(4096).fill(0);
        for (let x = 0; x < 64; x++) {
            grid[x] = x % 8 < 4 ? 4 : 2;
            grid[x + 64] = grid[x];
        }
        const objects = Array.from({ length: 4 }, (_, index) => ({
            ...createObject(base, 'panel-' + index, { x: 0, z: 7.3 - index * 3.25 }),
            name: 'Roof ' + index,
            scale: 2,
            height: 2.8,
            solid,
            sketch: { ...base.sketch, grid, depth: 16 }
        }));
        await page.goto('/#studio');
        await button(page, 'Worlds').click();
        await page.getByLabel('Import world').setInputFiles({
            name: 'canopy.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify({ ...base, objects }))
        });
        await expect(button(page, 'Worlds')).toHaveText(name);
        await button(page, 'Build').click();
        await button(page, 'Enter world').click();
        await page.getByRole('combobox', { name: 'Play speed' }).selectOption('0');
        await button(page, 'Photo mode').click();
        const pixels = await page.getByLabel('Photo preview').evaluate((node: HTMLCanvasElement) => {
            const { width, height } = node;
            const rgba = node.getContext('2d')!.getImageData(
                Math.floor(width * .36),
                Math.floor(height * .33),
                Math.floor(width * .28),
                Math.floor(height * .46)
            ).data;
            let count = 0;
            for (let i = 0; i < rgba.length; i += 4) {
                if (rgba[i] > 190 && rgba[i + 1] > 190 && rgba[i + 2] > 190) {
                    count++;
                }
            }
            return count;
        });
        await picture(page, solid ? 'covered-walk' : 'open-walk');
        await button(page, 'Back to freeze').click();
        await button(page, 'Resume').click();
        await button(page, 'Edit world').click();
        return pixels;
    }
    const exposed = await snowPixels(false);
    expect(exposed).toBeGreaterThan(0);
    expect(await snowPixels(true)).toBeLessThan(exposed * .5);
});
