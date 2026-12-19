import { expect, test } from '@playwright/test';
import { button } from './studio-controls.ts';

for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
    test('the resident invitation leaves the basket and crossing visible at ' + viewport.width, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto('/');
        await button(page, 'Choose world').click();
        await button(page, 'Little Fjord Village').click();
        await expect(button(page, 'Free flight')).toBeVisible();
        const invitation = button(page, 'How did you do that?');
        await page.keyboard.down('w');
        try {
            await expect(invitation).toBeInViewport({ ratio: 1 });
        }
        finally {
            await page.keyboard.up('w');
        }
        const bottom = await invitation.evaluate((element) => element.getBoundingClientRect().bottom);
        expect(bottom).toBeLessThan(viewport.height * .3);
        await invitation.click();
        await expect(page.getByRole('dialog', { name: 'Meet Pip' })).toBeVisible();
    });
}
