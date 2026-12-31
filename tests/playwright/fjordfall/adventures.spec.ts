import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { holdWorldSave } from './hold-world-save.ts';
import { button, picture } from './studio-controls.ts';

async function start(page: Page, name: string) {
    await page.goto('/#studio');
    await button(page, 'Help').click();
    await page.getByRole('searchbox').fill(name === 'Island' ? 'Nature' : name);
    const start = button(page, 'Start ' + name.toLowerCase());
    await expect(start).toBeVisible({ timeout: 1500 });
    await expect(page.getByRole('article').filter({ has: start }).getByText('Opens a new world.')).toBeVisible();
    if (name === 'Island') {
        await picture(page, 'island-guide');
    }
    await start.click();
    await expect(page.getByTitle('Dismiss adventure')).toContainText(name);
    await expect(page.getByTitle('Dismiss adventure')).not.toContainText('complete');
}
async function saved(page: Page, name: string) {
    await expect(page.getByTitle('Dismiss adventure')).toContainText(name + ' complete');
    await page.reload();
    await button(page, 'Help').click();
    await expect(page.getByText(name + ' complete', { exact: true })).toBeVisible();
}

test('Fish guides a swimmer into the practice lagoon', async ({ page }) => {
    await start(page, 'Fish');
    await button(page, 'Make 3D').click();
    await expect(page.getByTitle('Dismiss adventure')).toContainText('Play in world');
    for (const name of ['Play in world', 'Swim', 'Choose world', 'This world · Fish', 'Release fish', 'Edit world']) {
        await button(page, name).click();
    }
    await saved(page, 'Fish');
});

test('Island earns credit for new land and ignores a lighting change', async ({ page }) => {
    await start(page, 'Island');
    await expect(page.getByTitle('Dismiss adventure')).toContainText('Nature');
    await button(page, 'Nature').click();
    await page.getByLabel('Night', { exact: true }).check();
    await expect(button(page, 'Saved')).toBeVisible();
    await expect(page.getByTitle('Dismiss adventure')).not.toContainText('complete');
    await page.getByText('Coordinates', { exact: true }).click();
    await page.getByLabel('Terrain X').fill('16');
    await page.getByLabel('Terrain Z').fill('34');
    await button(page, 'Apply brush').click();
    await saved(page, 'Island');
});

test('Racing teaches the rounds control and keeps a playable course', async ({ page }) => {
    await start(page, 'Racing');
    await button(page, 'Games').click();
    await page.getByLabel('Rounds').selectOption('2');
    await expect(page.getByTitle('Dismiss adventure')).toContainText('Racing complete');
    await button(page, 'Enter world').click();
    await expect(page.getByText(/Round 1 of 2/)).toBeVisible();
    await button(page, 'Edit world').click();
    await saved(page, 'Racing');
});

test('Escape room teaches an ordered clue and keeps the message', async ({ page }) => {
    await start(page, 'Escape room');
    await button(page, 'Games').click();
    await page.getByLabel('Ordered quest').check();
    await page.getByLabel('Blue key dialogue').fill('Find the key!');
    await expect(page.getByTitle('Dismiss adventure')).toContainText('Escape room complete');
    await button(page, 'Enter world').click();
    await expect(page.getByText(/Blue key says “Find the key!”/)).toBeVisible();
    await button(page, 'Edit world').click();
    await saved(page, 'Escape room');
});

test('dismissing the racing hint during a save keeps credit after the write', async ({ page }) => {
    await start(page, 'Racing');
    await button(page, 'Games').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(holdWorldSave, false);
    await page.getByLabel('Rounds').selectOption('2');
    await expect(button(page, 'Saving')).toBeVisible();
    await page.getByTitle('Dismiss adventure').click();
    await button(page, 'Help').click();
    await expect(page.getByText('Racing complete', { exact: true })).toHaveCount(0);
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(page.getByText('Racing complete', { exact: true })).toBeVisible({ timeout: 2500 });
});

test('the named adventure comes before an incidental text match', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Help').click();
    await page.getByRole('searchbox').fill('island');
    await expect(page.getByRole('article').first()).toContainText('Start island', { timeout: 1000 });
    await expect(button(page, 'Start fish')).toBeVisible();
});

test('finish a pending placement before leaving for a practice world and find it again later', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await expect(button(page, 'Preview')).toBeVisible();
    await button(page, 'More tools').click();
    await button(page, 'Help').click();
    await expect(button(page, 'Start racing')).toBeDisabled({ timeout: 1200 });
    await button(page, 'Close guide').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Help').click();
    await button(page, 'Start racing').click();
    await expect(page.getByTitle('Dismiss adventure')).toContainText('Racing');
    await button(page, 'Worlds').click();
    await button(page, 'Fjordfall · 1 object').click();
    await button(page, 'Build').click();
    await expect(button(page, 'Creation 1')).toBeVisible();
    await expect(page.getByTitle('Dismiss adventure')).toHaveCount(0);
});

test('preview collaboration before choosing to share', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Help').click();
    await page.getByRole('searchbox').fill('collaboration');
    await expect(page.getByText('Hosting needs an account. Only share the code with friends.')).toBeVisible({
        timeout: 1500
    });
    await picture(page, 'collaboration-guide');
    await button(page, 'Start collaboration').click();
    await expect(page.getByTitle('Dismiss adventure')).toContainText('Together');
    await expect(button(page, 'Saved')).toBeVisible();
    await expect(page.getByLabel('Password')).toHaveCount(0);
});

test('hiding the hint keeps tracking the adventure', async ({ page }) => {
    await start(page, 'Racing');
    await page.getByTitle('Dismiss adventure').click();
    await button(page, 'Games').click();
    await page.getByLabel('Rounds').selectOption('2');
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Help').click();
    await expect(page.getByText('Racing complete', { exact: true })).toBeVisible({ timeout: 1500 });
    await button(page, 'Close guide').click();
    await expect(page.getByTitle('Dismiss adventure')).toHaveCount(0);
});
