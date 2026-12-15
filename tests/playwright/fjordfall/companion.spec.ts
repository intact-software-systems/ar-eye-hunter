import { expect, test, type Page } from '@playwright/test';
import { button, drawBoot, picture, worldFile } from './studio-controls.ts';

async function invite(page: Page) {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
    await picture(page, 'choices');
    await button(page, 'Companion').click();
    await button(page, 'Fjordfall · 0 objects').click();
    await button(page, 'Meet companion').click();
    await expect(button(page, 'My companion')).toBeVisible();
    await picture(page, 'home');
}

test('invite my boot, send it home and call it back without duplicating it', async ({ page }) => {
    await invite(page);
    await button(page, 'My companion').click();
    await picture(page, 'companion');
    await expect(page.getByRole('dialog')).toContainText('Fjordfall');
    await button(page, 'Send home').click();
    await expect(page.getByRole('dialog')).toContainText('At home');
    await button(page, 'Come along').click();
    await expect(button(page, 'Send home')).toBeVisible();
    await button(page, 'Forget companion').click();
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world.objects).toHaveLength(1);
});
