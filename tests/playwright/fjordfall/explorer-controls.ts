import { expect, type Page } from '@playwright/test';

import { button, drawBoot } from './studio-controls.ts';

export async function draftBootAndGoHome(page: Page) {
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    await expect(page.getByText('Draft saved', { exact: true })).toBeVisible();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
}

export async function selectBootDraft(page: Page) {
    const drawing = page.getByRole('combobox', { name: 'Drawing', exact: true });
    const boot = drawing.getByRole('option', { name: /Creation 1/ });
    await drawing.selectOption({ label: await boot.innerText() });
    return drawing;
}

export async function saveVioletFox(page: Page) {
    await page.goto('/');
    await button(page, 'My explorer').click();
    await button(page, 'Fox').click();
    await page.getByRole('combobox', { name: 'Coat' }).selectOption('Violet');
    await button(page, 'Keep explorer').click();
    await expect(page.getByText('Explorer saved on this device.')).toBeVisible();
    await button(page, 'Done').click();
}

export async function enterAsFox(page: Page, landscape: 'Grasslands' | 'Fjordfall') {
    await saveVioletFox(page);
    await button(page, 'Choose world').click();
    await button(page, landscape).click();
    await expect(button(page, 'Camera')).toBeVisible();
}

interface CoatSample {
    readonly violet: number;
    readonly gold: number;
    readonly row: number;
    readonly overWater: boolean;
}

export function measureCoat(page: Page, view: 'Walker' | 'Pilot' = 'Walker') {
    return page.evaluate((view) => {
        const source = document.querySelector('canvas')!;
        const capture = document.createElement('canvas');
        capture.width = 180;
        capture.height = 240;
        const context = capture.getContext('2d')!;
        return new Promise<CoatSample>((resolve) =>
            requestAnimationFrame(() => {
                context.drawImage(source, 0, 0, 180, 240);
                const pixels = context.getImageData(55, view === 'Pilot' ? 40 : 90, 70, 140).data;
                let violet = 0, gold = 0, rows = 0;
                for (let i = 0; i < pixels.length; i += 4) {
                    const [r, g, b] = pixels.subarray(i, i + 3);
                    if (r > 135 && r > g + 28 && g > b + 50) {
                        gold++;
                    }
                    if (b > r * 1.12 && r > g * 1.23 && b > 70) {
                        violet++;
                        rows += Math.floor(i / 4 / 70);
                    }
                }
                // Watch the ground to the right of the avatar, away from its swinging arms.
                const ground = context.getImageData(150, 198, 24, 20).data;
                let water = 0;
                for (let i = 0; i < ground.length; i += 4) {
                    const [r, g, b] = ground.subarray(i, i + 3);
                    if (g > 1.5 * r && b > 1.5 * r && b > g * .8) {
                        water++;
                    }
                }
                resolve({ violet, gold, row: rows / violet, overWater: water > 24 * 20 * .75 });
            })
        );
    }, view);
}
