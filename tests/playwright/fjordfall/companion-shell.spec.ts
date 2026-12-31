import { expect, test } from '@playwright/test';

import { starterTerrain } from '../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

import { advanceFrames } from './rendering-checks.ts';
import { button, drawBoot, picture } from './studio-controls.ts';

test('a walk with my drawing earns one shell for its home and keeps its tricks offline', async ({ page, context }) => {
    const start = new Date('2026-01-01T12:00:00Z');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (
        const name of [
            'Make 3D',
            'Play in world',
            'Make a friend',
            'Here · Fjordfall',
            'My companion',
            'Tricks'
        ]
    ) {
        await button(page, name).click();
    }
    await page.getByLabel('Trick name').fill('Skip');
    await button(page, 'Hop').click();
    await button(page, 'Teach trick').click();
    await expect(button(page, 'Show Skip')).toBeEnabled();
    await button(page, 'Back').click();
    await button(page, 'Decorate house').click();
    const left = page.getByLabel('Left side');
    const right = page.getByLabel('Right side');
    await expect(left.getByRole('option', { name: 'Shell', exact: true })).toHaveCount(0);
    await button(page, 'Back').click();
    const welcome = button(page, 'Welcome home');
    await expect(welcome).toHaveCount(0);
    await button(page, 'Fly').click();
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    await button(page, 'Worlds').click();
    const cove = { ...createWorld('shore'), name: 'Cove', terrain: starterTerrain('Archipelago') };
    await page.getByLabel('Import world').setInputFiles({
        name: 'cove.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(cove))
    });
    await expect(button(page, 'Worlds').getByText('Cove', { exact: true })).toBeAttached();
    await page.clock.install({ time: start });
    await page.reload();
    await button(page, 'Enter world').click();
    await expect(button(page, 'My companion')).toBeVisible();
    await page.clock.pauseAt(new Date(start.getTime() + 120000));
    await advanceFrames(page, 3);
    await picture(page, 'start');
    // Face south and pass the fallen branch on its east side.
    for (let i = 0; i < 3; i++) {
        await page.mouse.move(64, 385);
        await page.mouse.down();
        await page.mouse.move(326, 385, { steps: 3 });
        await page.mouse.up();
        await advanceFrames(page, 2);
    }
    await picture(page, 'meadow');
    await page.keyboard.down('w');
    await advanceFrames(page, 20);
    await page.keyboard.up('w');
    await page.keyboard.down('d');
    await advanceFrames(page, 8);
    await page.keyboard.up('d');
    await advanceFrames(page, 10);
    await expect(page.getByText('Shell found together · My companion → Decorate house')).toBeInViewport();
    await picture(page, 'found');
    await button(page, 'Map').click();
    await expect(page.getByRole('dialog', { name: 'Exploration map' })).toContainText(/You · -[23], 1[67] ·/);
    await button(page, 'Back').click();
    await page.clock.resume();
    await button(page, 'My companion').click();
    await button(page, 'Decorate house').click();
    await expect(left.getByRole('option', { name: 'Shell', exact: true })).toHaveCount(1, { timeout: 3000 });
    await left.selectOption('Shell');
    await expect(right.getByRole('option', { name: 'Shell', exact: true })).toHaveCount(0);
    await expect(page.getByText('We found this shell together at Shell Cove.')).toBeVisible();
    await picture(page, 'home');
    await button(page, 'Save home').click();
    await expect(button(page, 'Decorate house')).toBeEnabled();
    // Welcome home appears during Saving… too. Wait for the flight status to return before reload.
    await expect(page.getByText('Flying with you', { exact: true })).toBeVisible();
    await expect(welcome).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Enter world').click();
    await page.clock.pauseAt(new Date(start.getTime() + 360000));
    await advanceFrames(page, 2);
    const map = page.getByRole('dialog', { name: 'Exploration map' });
    await button(page, 'Map').click();
    await expect(map).toContainText('You · 0, 10 ·');
    await button(page, 'Back').click();
    await button(page, 'My companion').click();
    const stage = page.getByLabel('Welcome home');
    await expect(stage).toHaveCount(0);
    await welcome.click();
    await expect(stage).toBeInViewport({ ratio: .99 });
    await expect(page.getByText('Celebrate · Skip')).toBeVisible();
    await picture(page, 'still');
    await button(page, 'Skip').click();
    // The first keydown must reach play without a refocus, another tap or a timer.
    await page.keyboard.down('w');
    await advanceFrames(page, 10);
    await page.keyboard.up('w');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await button(page, 'Map').click();
    await expect(map).toContainText('You · 0, 7 ·');
    await picture(page, 'walk-after-skip');
    await button(page, 'Back').click();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await button(page, 'My companion').click();
    await welcome.click();
    await advanceFrames(page, 16);
    await picture(page, 'welcome');
    const resting = await stage.screenshot();
    await button(page, 'Again').click();
    await advanceFrames(page, 7);
    await picture(page, 'hop');
    expect((await stage.screenshot()).equals(resting)).toBe(false);
    await button(page, 'Back').click();
    await page.clock.resume();
    await button(page, 'Decorate house').click();
    await expect(left).toHaveValue('Shell');
    await picture(page, 'offline');
    await left.selectOption('Empty');
    await button(page, 'Save home').click();
    await expect(welcome).toHaveCount(0);
    await button(page, 'Decorate house').click();
    await expect(left).toHaveValue('Empty');
    await expect(right.getByRole('option', { name: 'Shell', exact: true })).toHaveCount(1);
    await button(page, 'Back').click();
    await button(page, 'Tricks').click();
    await expect(button(page, 'Show Skip')).toBeEnabled();
});
