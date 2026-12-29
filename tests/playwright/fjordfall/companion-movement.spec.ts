import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    picture
} from './studio-controls.ts';

test('give a hand-drawn boot flight and remember its movement after reload', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Make a friend').click();
    await expect(page.getByText(/Try swimming/)).toHaveCount(0);
    await expect(button(page, 'Ground')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Fly').click();
    await expect(button(page, 'Fly')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Fly preview')).toBeVisible();
    const wings = button(page, 'Extra wings');
    await expect(wings).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'fly-choice');
    await wings.click();
    await expect(wings).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Ground').click();
    await expect(page.getByLabel('Fly preview')).toHaveCount(0);
    await button(page, 'Fly').click();
    await expect(wings).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Here · Fjordfall').click();
    await expect(button(page, 'My companion')).toBeVisible();
    await picture(page, 'flying');
    await button(page, 'Free flight').click();
    await button(page, 'Ascend').hover();
    await page.mouse.down();
    await expect(page.getByLabel('Flight height')).toHaveText(/^(?:[7-9]|[1-9]\d+) m$/);
    await page.mouse.up();
    await picture(page, 'aloft');
    const { width, height } = page.viewportSize()!;
    const y = height * .36;
    await page.mouse.move(width / 2, y);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) {
        await page.mouse.move(width / 2 + i * 16, y);
    }
    await page.mouse.up();
    await picture(page, 'bank');
    await button(page, 'Return to avatar').click();
    await button(page, 'My companion').click();
    await expect(page.getByRole('dialog')).toContainText('Flying with you');
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
    await expect(page.getByRole('dialog')).toContainText('Flying with you');
});

test('suggest flight for a winged drawing and allow another choice', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Bring to life',
            'Fly',
            'Keep for later',
            'Bring to life',
            'Make a friend'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Fly')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Ground').click();
    await expect(button(page, 'Ground')).toHaveAttribute('aria-pressed', 'true');
});

// In Play the water darkens the trout. Look for its orange body with blue-green water underneath.
async function visibleSwimmer(bytes: string) {
    const image = new Image();
    image.src = 'data:image/png;base64,' + bytes;
    await image.decode();
    const canvas = document.createElement('canvas');
    const width = canvas.width = image.width;
    const height = canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, width, height).data;
    let orange = 0;
    let water = 0;
    for (let i = 0; i < pixels.length; i += 4) {
        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
        if (r > 100 && r > g + 30 && g > b + 12) {
            orange++;
        }
        if (i > pixels.length / 2 && g > r + 45 && b > r + 25) {
            water++;
        }
    }
    return orange > width * height * .003 && water > width * height * .05;
}

test('invite a trout into the water beside the island', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Make a friend']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Ground')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(/Try swimming/)).toBeInViewport({ ratio: .98, timeout: 1500 });
    await picture(page, 'trout-suggestion');
    await button(page, 'Swim').click();
    await expect(page.getByText(/Try swimming/)).toHaveCount(0);
    await expect(button(page, 'Swim')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(/near open water/)).toBeVisible();
    await expect(page.getByLabel('Swimming preview')).toBeVisible();
    await expect(button(page, 'Try Archipelago')).toBeVisible();
    await picture(page, 'swim-choice');
    await button(page, 'Archipelago').click();
    await expect(page.getByText(/Preview .*Archipelago .*Water/)).toBeVisible();
    await expect(page.getByText(/swim.*when.*room nearby/i)).toBeVisible();
    await picture(page, 'swimming-home');
    const preview = page.getByLabel('Companion placement preview');
    await expect.poll(async () => {
        const png = await preview.screenshot();
        return page.evaluate(visibleSwimmer, png.toString('base64'));
    }).toBe(true);
    await button(page, 'Meet companion').click();
    await expect(button(page, 'My companion')).toBeVisible();
    // The camera aims at the body centre. Sample around that point so the sky and bank
    // don't dominate the measurement on a wide viewport.
    const { width, height } = page.viewportSize()!;
    const span = Math.min(width * .6, height * .32);
    await expect.poll(async () => {
        const png = await page.screenshot({
            clip: { x: (width - span) / 2, y: height * .39, width: span, height: height * .22 }
        });
        return page.evaluate(visibleSwimmer, png.toString('base64'));
    }).toBe(true);
    await picture(page, 'swimming');
    await button(page, 'My companion').click();
    await expect(page.getByRole('dialog')).toContainText('Swimming with you');
});

test('a swimmer waits for water in a dry world', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Bring to life',
            'Make a friend',
            'Swim',
            'Blank world',
            'Meet companion'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'My companion')).toContainText('Waiting for water');
    await picture(page, 'dry-paw');
    await button(page, 'My companion').click();
    await expect(page.getByRole('dialog')).toContainText('Waiting for water');
    await picture(page, 'dry-world');
});

test('find water previews a new home before meeting and keeps it across visits', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Make a friend', 'Swim']) {
        await button(page, name).click();
    }
    await page.getByLabel('Companion name').fill('Ripple');
    await button(page, 'Blank world').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(/wait/i, { useInnerText: true });
    const find = button(page, 'Find water');
    await expect(find).toBeInViewport({ ratio: 1 });
    await find.click();
    await expect(page.getByText(/Preview .*Archipelago .*Water/)).toBeVisible();
    await button(page, 'Back').click();
    await expect(page.getByLabel('Companion name')).toHaveValue('Ripple');
    await expect(button(page, 'Archipelago · 1 object')).toHaveCount(0);
    for (const name of ['Blank world', 'Find water', 'Meet companion', 'My companion']) {
        await button(page, name).click();
    }
    await expect(dialog).toContainText('Swimming with you');
    for (
        const name of [
            'Close',
            'Edit world',
            'Worlds',
            'New world',
            'Ideas',
            'Use starter',
            'Enter world',
            'My companion'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(dialog).toContainText('Waiting for water');
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Visit their world', 'My companion']) {
        await button(page, name).click();
    }
    await expect(dialog).toContainText('Ripple');
    await expect(dialog).toContainText('Swimming with you');
});
