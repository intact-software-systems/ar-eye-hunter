import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { writeFile } from 'node:fs/promises';

import { button } from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

test.use({ reducedMotion: 'reduce' });

test('a quiet wildlife choice survives offline reload without turning off residents', async ({ page, context }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    const wildlife = page.getByRole('combobox', { name: 'Ambient wildlife' });
    await expect(wildlife).toHaveValue('On');
    await wildlife.selectOption('Off');
    await expect(wildlife).toBeEnabled();
    await button(page, 'Close').click();
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Settings').click();
    await expect(wildlife).toBeEnabled();
    await expect(wildlife).toHaveValue('Off');
    await button(page, 'Close').click();
    await button(page, 'Choose world').click();
    await expect(page.getByRole('checkbox', { name: 'Meet residents' })).toBeChecked();
    await button(page, 'Snowlands').click();
    await button(page, 'Play menu').click();
    await expect(button(page, 'Hide residents')).toBeVisible();
    await button(page, 'Hide residents').click();
    await button(page, 'Close').click();
    await changeWildlifeAndReenter(page, 'On');
    expect(await readRabbitPhoto(page, 'offline')).toBeGreaterThan(100);
});

test('the Snowlands rabbit visits on Low with residents hidden and leaves when wildlife is off', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Close').click();
    await button(page, 'Choose world').click();
    await page.getByRole('checkbox', { name: 'Meet residents' }).uncheck();
    await button(page, 'Snowlands').click();
    await button(page, 'Play menu').click();
    await expect(button(page, 'Show residents')).toBeVisible();
    await button(page, 'Close').click();
    const visiting = await readRabbitPhoto(page, 'visiting');
    expect(visiting, 'Warm tan fur on the snow').toBeGreaterThan(100);

    await changeWildlifeAndReenter(page, 'Off');
    await button(page, 'Play menu').click();
    await expect(button(page, 'Show residents')).toBeVisible();
    await button(page, 'Close').click();
    expect(await readRabbitPhoto(page, 'quiet')).toBeLessThan(visiting / 10);
});

async function changeWildlifeAndReenter(page: Page, choice: 'On' | 'Off') {
    await button(page, 'Edit world').click();
    await openEditorSettings(page);
    const wildlife = page.getByRole('combobox', { name: 'Ambient wildlife' });
    await expect(wildlife).toHaveValue(choice === 'On' ? 'Off' : 'On');
    await wildlife.selectOption(choice);
    await expect(wildlife).toBeEnabled();
    await button(page, 'Close').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toBeVisible();
}

async function readRabbitPhoto(page: Page, name: string) {
    const speed = page.getByLabel('Play speed');
    await page.evaluate(async () => {
        // SoloPlay caps each frame at five ticks. Allow both settings 60 ticks of stillness plus one capped frame.
        let previous = await new Promise<number>(requestAnimationFrame);
        let ticks = 0;
        while (ticks < 65) {
            const now = await new Promise<number>(requestAnimationFrame);
            ticks += Math.min(5, (now - previous) * 60 / 1000);
            previous = now;
        }
    });
    await button(page, 'Play menu').click();
    await expect(speed).toHaveValue('1');
    await speed.selectOption('0');
    await button(page, 'Photo mode').click();
    const photo = page.getByLabel('Photo preview');
    const fur = await photo.evaluate((canvas: HTMLCanvasElement) => {
        // The camera keeps its vertical field of view. Sample the clearing below the cabin and lantern.
        const { width, height } = canvas;
        const span = Math.floor(height * .44);
        const pixels = canvas.getContext('2d')!.getImageData(
            (width - span) / 2,
            height * .44,
            span,
            height * .3
        ).data;
        let count = 0;
        for (let index = 0; index < pixels.length; index += 4) {
            const red = pixels[index], green = pixels[index + 1], blue = pixels[index + 2];
            if (red > 95 && red > green + 18 && green > blue + 10) {
                count++;
            }
        }
        return count;
    });
    const png = await photo.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await writeFile(test.info().outputPath(name + '.png'), Buffer.from(png.split(',')[1], 'base64'));
    await button(page, 'Back to freeze').click();
    await button(page, 'Resume').click();
    return fur;
}
