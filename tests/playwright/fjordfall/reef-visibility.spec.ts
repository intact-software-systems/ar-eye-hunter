import { expect, test } from '@playwright/test';

import { GRID_SIZE } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import { underwaterAdventure } from '../../../apps/fjordfall/src/games/underwater-adventure.ts';
import { editTerrain } from '../../../apps/fjordfall/src/terrain/edit-terrain.ts';
import type { Terrain } from '../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import { button, changePlaySpeed } from './studio-controls.ts';
import { chooseWorldFile, openEditorSettings } from './worlds-controls.ts';

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });

test('recognise a single gold block, charcoal cross and pearl on a moonlit reef', async ({ page }) => {
    const reef = underwaterAdventure(createWorld('crossing'));
    if (!reef.terrain) {
        throw new Error('The underwater adventure needs a seabed.');
    }
    let terrain: Terrain = { ...reef.terrain, landscape: 'Archipelago', seed: 44, night: true };
    const brush = { radius: 2, material: 'Grass' } as const;
    for (const y of [-4, -3, -2, -1]) {
        terrain = editTerrain(terrain, { x: 13, y, z: 1 }, { ...brush, mode: 'Place' });
    }
    terrain = editTerrain(terrain, { x: 13, y: -1, z: 1 }, { ...brush, mode: 'Raise' });
    const objects = reef.objects.slice(0, 3).map((item, index) => {
        if (index === 0) {
            return { ...item, scale: .5, z: 3 };
        }
        const dark = index === 1;
        const grid = Array<number>(item.sketch.grid.length).fill(0);
        const center = GRID_SIZE / 2 * (GRID_SIZE + 1);
        for (const offset of dark ? [-GRID_SIZE, -1, 0, 1, 2, GRID_SIZE] : [0]) {
            grid[center + offset] = dark ? 15 : 2;
        }
        return { ...item, x: dark ? 15.25 : 16.75, z: 5.5, sketch: { ...item.sketch, depth: 1, grid } };
    });

    await page.goto('/#studio');
    await openEditorSettings(page);
    await page.getByLabel('Graphics quality').selectOption('High');
    await button(page, 'Close').click();
    await button(page, 'Worlds').click();
    const chooser = await chooseWorldFile(page);
    await chooser.setFiles({
        name: 'reef.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...reef, terrain, objects }))
    });
    await button(page, 'Build').click();
    await button(page, 'Enter world').click();
    await expect(page.getByText(/Underwater · 2.4 m deep/)).toBeVisible();
    await changePlaySpeed(page, '0');
    await button(page, 'Photo mode').click();
    const contrast = await page.getByLabel('Photo preview').evaluate(readReefContrast);
    // Scene-specific guardrails for preserved pigment against the adjacent bank.
    expect(contrast.gold).toBeGreaterThan(1.6);
    expect(contrast.charcoal).toBeGreaterThan(2);
    expect(contrast.pearl).toBeGreaterThan(1.8);
});

function readReefContrast(photo: HTMLCanvasElement) {
    const context = photo.getContext('2d')!;
    function linear(value: number) {
        const channel = value / 255;
        return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    }
    function luminance(x: number, y: number) {
        const pixels = context.getImageData(x - 3, y - 3, 7, 7).data;
        let sum = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            sum += .2126 * linear(pixels[i]) + .7152 * linear(pixels[i + 1]) + .0722 * linear(pixels[i + 2]);
        }
        return sum / 49 + .05;
    }
    return {
        gold: luminance(316, 485) / luminance(330, 485),
        charcoal: luminance(112, 470) / luminance(95, 470),
        pearl: luminance(201, 380) / luminance(240, 380)
    };
}
