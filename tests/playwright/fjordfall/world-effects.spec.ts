import {
    expect,
    test,
    type Page
} from '@playwright/test';
import sharp from 'sharp';

import {
    button,
    drawBoot,
    picture,
    place
} from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

async function checkCompanionInstructions(page: Page) {
    await button(page, 'World effect').click();
    const companion = button(page, 'Call companion');
    if (test.info().project.use.hasTouch) {
        await companion.tap();
    }
    else {
        await companion.click();
    }
    const instructions = page.getByText(/4 m radius.*Stop/);
    await expect(instructions).toBeInViewport({ ratio: 1 });
    expect(
        await instructions.evaluate((paragraph) => {
            const { left, bottom } = paragraph.getBoundingClientRect();
            return document.elementFromPoint(left + 2, bottom - 2) === paragraph;
        })
    ).toBe(true);
    await picture(page, 'stop-' + page.viewportSize()?.width);
}

test('the full Stop instruction stays above the sticky actions for Call companion', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await checkCompanionInstructions(page);
    if (test.info().project.name === 'phone') {
        await button(page, 'Close settings').click();
        await page.setViewportSize({ width: 844, height: 390 });
        await checkCompanionInstructions(page);
    }
});

test('selecting weather with Space keeps the focused choice visible in landscape', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'World effect').click();
    for (const name of ['Rain', 'Warmth']) {
        const choice = button(page, name);
        await choice.press('Space');
        await expect(choice).toHaveAttribute('aria-pressed', 'true');
        await expect(choice).toBeFocused();
        await expect.soft(choice).toBeInViewport({ ratio: .99, timeout: 500 });
        await picture(page, name);
    }
});

test('undoing Free play closes the effect editor when the race returns', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Build',
            'Games',
            'Race',
            'Enter world',
            'Edit world',
            'Games',
            'Free play',
            'First gate',
            'Abilities'
        ]
    ) {
        await button(page, name).click();
    }
    await button(page, 'World effect').click();
    await button(page, 'Stars').click();
    await expect(button(page, 'Try World effect')).toBeEnabled();
    await button(page, 'Undo').click();
    await expect(button(page, 'Try World effect')).toHaveCount(0);
    await expect(button(page, 'Keep ability')).toHaveCount(0);
    await expect(button(page, 'Drive')).toBeVisible();
    await expect(button(page, 'World effect')).toHaveCount(0);
    await expect(page.getByText('World effects are unavailable during games.')).toBeVisible();
});

test('a flying boot can start and stop a decorative rainbow without leaving the seat', async ({ page }) => {
    await page.goto('/#studio');
    await drawBoot(page);
    await place(page);
    const effect = button(page, 'World effect');
    await effect.click();
    await button(page, 'Rainbow trail').click();
    await expect(page.getByText(/cannot carry you across water/)).toBeVisible();
    await button(page, 'Keep ability').click();
    await expect(effect).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Fly').click();
    await button(page, 'Try Fly').click();

    const start = button(page, 'Start Rainbow trail');
    await expect(start).toBeInViewport({ ratio: 1 });
    await expect(start).toHaveAccessibleDescription('Creation 1 · 4 m radius · 12 s');
    await start.click();
    await page.keyboard.down('r');
    await page.keyboard.down('w');
    try {
        await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
        const stop = button(page, 'Stop Rainbow trail');
        // The fixed-step clock needs at least twelve rendered frames to count down one second.
        await expect(stop).toContainText(/4 m radius · (1[01]|[1-9]) s/, { timeout: 20000 });
        await expect(stop).toBeInViewport({ ratio: 1 });
        await picture(page, 'flying-rainbow');
        await stop.click();
    }
    finally {
        await page.keyboard.up('w');
        await page.keyboard.up('r');
    }
    await expect(start).toBeVisible();
    await expect(button(page, 'Exit Creation 1')).toBeInViewport();
    await button(page, 'Back').click();
    await button(page, 'Close settings').click();
    await button(page, 'Undo').click();
    await expect(effect).toHaveAttribute('aria-pressed', 'false');
});

test('try flowers around a stationary drawing on Low with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await openEditorSettings(page);
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Close').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'World effect').click();
    await button(page, 'Open flowers').click();
    await button(page, 'Try World effect').click();
    const start = button(page, 'Start Open flowers');
    await expect(start).toBeInViewport({ ratio: 1 });
    const petals = async (path?: string) => countPetalPixels(await page.screenshot({ path }));
    const before = await petals();
    await start.click();
    const stop = button(page, 'Stop Open flowers');
    await expect(stop).toBeInViewport({ ratio: 1 });
    const flowers = test.info().outputPath('flowers.png');
    await expect.poll(() => petals(flowers)).toBeGreaterThan(before + 20);
    await stop.click();
    await expect(start).toBeVisible();
    await expect.poll(petals).toBeLessThan(before + 10);
});

async function countPetalPixels(bytes: Buffer) {
    // Keep PNG decoding off the browser thread that is painting the effect.
    const { data: pixels, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const stride = info.width * info.channels;
    const start = Math.floor(info.height * .3) * stride;
    const end = start + Math.floor(info.height * .4) * stride;
    let count = 0;
    for (let i = start; i < end; i += info.channels) {
        const red = pixels[i], green = pixels[i + 1], blue = pixels[i + 2];
        const pink = red > 210 && red > blue + 45 && blue > green + 15 && blue > 110;
        const violet = blue > 210 && blue > red + 40 && red > green + 12 && green > 100;
        if (pink || violet) {
            count++;
        }
    }
    return count;
}
