import { expect, type Page } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

export async function approachResident(page: Page, touch: boolean, resident: string) {
    const prompt = button(page, 'How did you do that?');
    await expect(prompt).toHaveCount(0);
    await picture(page, resident.toLowerCase() + '-arrival');
    if (touch) {
        const stick = button(page, 'Movement stick');
        const box = (await stick.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + 6);
        await page.mouse.down();
    }
    else {
        await page.keyboard.down('w');
    }
    try {
        await expect(prompt).toBeInViewport({ ratio: 1, timeout: 6000 });
    }
    finally {
        if (touch) {
            await page.mouse.up();
        }
        else {
            await page.keyboard.up('w');
        }
    }
    await picture(page, resident.toLowerCase() + '-close');
    if (touch) {
        await prompt.tap();
    }
    else {
        await prompt.press('Enter');
    }
    await expect(page.getByRole('dialog', { name: 'Meet ' + resident })).toBeVisible();
}
