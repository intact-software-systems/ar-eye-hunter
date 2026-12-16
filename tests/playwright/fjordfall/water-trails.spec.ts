import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { writeFile } from 'node:fs/promises';

import { button, picture } from './studio-controls.ts';

interface WakePhoto {
    readonly png: string;
    readonly foam: number;
    readonly rightFraction: number;
}

test('boat wake follows a turn, freezes in photos and fades after stopping', async ({ page }) => {
    const start = new Date('2026-01-01T12:00:00Z');
    await page.clock.install({ time: start });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('High');
    await button(page, 'Close').click();
    for (
        const name of ['Choose world', 'Adventures', 'The Lost Lighthouse', 'Use starter', 'Boat', 'Start adventure']
    ) {
        await button(page, name).click();
    }
    await expect(page.getByText(/Quest 0 \/ 3 · Collect Sunstone/)).toBeVisible({ timeout: 25000 });
    await page.clock.pauseAt(new Date(start.getTime() + 120000));
    await advanceFrames(page, 16);
    await picture(page, 'start');

    await page.keyboard.down('w');
    await advanceFrames(page, 14);
    await picture(page, 'straight');
    await page.keyboard.down('d');
    await advanceFrames(page, 5);
    await page.keyboard.up('d');
    await page.keyboard.up('w');
    await picture(page, 'turn');
    await expect(page.getByText(/Quest 1 \/ 3/)).toBeVisible();

    const speed = page.getByRole('combobox', { name: 'Play speed' });
    await speed.selectOption('0');
    await advanceFrames(page, 2);
    const moving = await readWakePhoto(page, 'turn-photo');
    await advanceFrames(page, 20);
    const frozen = await readWakePhoto(page, 'frozen');

    await button(page, 'Resume').click();
    await advanceFrames(page, 40);
    await speed.selectOption('0');
    await advanceFrames(page, 2);
    const stopped = await readWakePhoto(page, 'still');

    expect(frozen.png === moving.png, 'Photo mode should freeze the crossing').toBe(true);
    expect(moving.foam, 'Pale wake behind the stern').toBeGreaterThan(.002);
    expect(moving.rightFraction, 'Old wake bends to the right in the chase view').toBeGreaterThan(.65);
    expect(stopped.foam).toBeLessThan(moving.foam / 4);
});

async function readWakePhoto(page: Page, name: string): Promise<WakePhoto> {
    await button(page, 'Photo mode').click();
    const preview = page.getByLabel('Photo preview');
    const photo = await preview.evaluate((node: HTMLCanvasElement) => {
        const { width, height } = node;
        // Boat size scales with frame height, even in portrait. Sample just aft of the stern.
        const span = Math.floor(height * .4);
        const pixels = node.getContext('2d')!.getImageData(
            Math.floor((width - span) / 2),
            Math.floor(height * .68),
            span,
            Math.floor(height * .12)
        ).data;
        let pale = 0;
        let right = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i + 1] > 120 && pixels[i + 2] > 120) {
                pale++;
                if ((i / 4) % span >= span / 2) {
                    right++;
                }
            }
        }
        return { png: node.toDataURL(), foam: pale * 4 / pixels.length, rightFraction: pale ? right / pale : 0 };
    });
    await writeFile(test.info().outputPath(name + '.png'), Buffer.from(photo.png.split(',')[1], 'base64'));
    await button(page, 'Back to freeze').click();
    return photo;
}

async function advanceFrames(page: Page, count: number) {
    for (let i = 0; i < count; i++) {
        await page.clock.fastForward(75);
    }
}
