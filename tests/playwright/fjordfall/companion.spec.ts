import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    place,
    worldFile
} from './studio-controls.ts';

async function invite(page: Page, home?: string) {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Play in world').click();
    await picture(page, 'choices');
    await button(page, 'Make a friend').click();
    if (home) {
        await button(page, 'Change world').click();
        await button(page, home).click();
        await button(page, 'Meet companion').click();
    }
    else {
        await button(page, 'Here · Fjordfall').click();
    }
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
    await expect(button(page, 'Forget companion')).toBeHidden({ timeout: 1200 });
    await button(page, 'Manage').click();
    await button(page, 'Forget companion').click();
    await button(page, 'Confirm forget companion').click();
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world.objects).toHaveLength(1);
});

test('visit another project, remember home across reload and return without changing either world', async ({ page }) => {
    await invite(page);
    await button(page, 'Edit world').click();
    const home = (await worldFile(page)).world;
    await button(page, 'New world').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const destination = (await worldFile(page)).world;
    expect(destination.id).not.toBe(home.id);
    await button(page, 'Close').click();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
    const menu = page.getByRole('dialog', { name: 'My companion' });
    await expect(menu).toContainText(/Home · Save \d+ · Fjordfall · 1 object/);
    await expect(menu).toContainText(/Visiting Save \d+ · Fjordfall · 0 objects/);
    await picture(page, 'visiting');
    await button(page, 'Close').click();
    await picture(page, 'guest');
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world).toEqual(destination);
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
    await expect(menu).toContainText(/Visiting Save \d+ · Fjordfall · 0 objects/);
    await button(page, 'Send home').click();
    await expect(menu).toContainText('At home');
    await expect(button(page, 'Come along')).toBeEnabled();
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
    await expect(menu).toContainText('At home');
    await button(page, 'Visit their world').click();
    await expect(button(page, 'My companion')).toBeVisible();
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world).toEqual(home);
});

test('take a companion through a portal and back without leaving a copy', async ({ page }) => {
    await invite(page, 'Archipelago');
    await button(page, 'Edit world').click();
    await button(page, 'Worlds').click();
    await button(page, 'New world').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    await page.getByLabel('World portal').selectOption({ label: 'Archipelago' });
    await expect(page.getByText('Face this creation in Play and choose Travel to Archipelago.')).toBeVisible();
    const destination = (await worldFile(page)).world;
    await button(page, 'Close').click();
    await button(page, 'Enter world').click();
    await button(page, 'Travel to Archipelago').click();
    const back = page.getByRole('button', { name: /^Back to Save .*Fjordfall · 1 object$/ });
    await expect(back).toBeVisible();
    await picture(page, 'portal-arrival');
    await button(page, 'My companion').click();
    const menu = page.getByRole('dialog', { name: 'My companion' });
    await expect(menu).toContainText('Following you');
    await button(page, 'Close').click();
    await back.click();
    await expect(button(page, 'Travel to Archipelago')).toBeVisible();
    await button(page, 'My companion').click();
    await expect(menu).toContainText(/Visiting Save \d+ · Fjordfall/);
    await expect(menu).toContainText('Home · Archipelago');
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world).toEqual(destination);
});
