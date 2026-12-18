import { expect, type Page } from '@playwright/test';

import { button } from './studio-controls.ts';

export async function meet(page: Page, name?: string) {
    await page.goto('/#studio');
    await drawTrout(page, name);
    await button(page, 'Fjordfall · 0 objects').click();
    await button(page, 'Meet companion').click();
    await button(page, 'My companion').click();
    await expect(button(page, 'Forget companion')).toBeEnabled();
}

async function drawTrout(page: Page, name?: string) {
    for (const action of ['Try the trout', 'Make 3D', 'Bring to life', 'Companion']) {
        await button(page, action).click();
    }
    if (name) {
        await page.getByLabel('Companion name').fill(name);
    }
}

export async function prepareSecondFriend(page: Page) {
    for (const name of ['Close', 'Edit world', 'Worlds', 'New world']) {
        await button(page, name).click();
    }
    await drawTrout(page, 'Pebble');
    await page.getByRole('button', { name: /^Save .*Fjordfall · 0 objects$/ }).click();
}
