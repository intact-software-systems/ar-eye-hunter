import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    fillSquare,
    picture,
    worldFile
} from './studio-controls.ts';

test('a resting friend identifies its home beside a namesake paper draft after a delivery', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (
        const step of [
            'Make 3D',
            'Play in world',
            'Make a friend',
            'Fly',
            'Here · Fjordfall',
            'My companion',
            'Send home',
            'Close',
            'Edit world',
            'Worlds',
            'New world',
            'Draw mine'
        ]
    ) {
        await button(page, step).click();
    }
    await button(page, 'Colour #ab74ce').click();
    await fillSquare(page);
    for (const step of ['Make 3D', 'Play in world', 'Drive', 'Berry', 'Wings and wheels', 'Other worlds']) {
        await button(page, step).click();
    }
    const destination = page.getByRole('button', { name: /Fjordfall · 1 object$/ }).first();
    await expect(destination).toContainText('Friend’s home');
    const portrait = await destination.locator('svg path').first().getAttribute('d');
    expect(portrait).toBeTruthy();
    await destination.click();
    await button(page, 'Start driving').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects.map((item) => item.name)).toEqual(['Creation 1', 'Creation 2']);
    const worlds = page.getByRole('dialog', { name: 'Local worlds' });
    const current = worlds.getByRole('button', { name: /^Current world/ });
    await expect(current).toContainText('Friend’s home');
    await expect(current.locator('svg path').first()).toHaveAttribute('d', portrait!);
    await worlds.getByRole('button', { name: 'Home' }).click();
    const recent = page.getByRole('region', { name: 'Recent projects' }).getByRole('button');
    const paper = recent.filter({ hasText: 'On paper' });
    await expect(paper).toBeVisible();
    await expect(paper.locator('svg path').first()).not.toHaveAttribute('d', portrait!);
    const resume = button(page, 'Continue');
    await expect.soft(resume).toContainText('Friend’s home', { timeout: 2000 });
    await expect(resume).toContainText('Creation 2');
    await expect(resume.locator('path[fill="#ab74ce"]')).toBeVisible();
    await expect(resume).toBeInViewport({ ratio: 1 });
    await expect(resume.getByText('Build', { exact: true })).toBeVisible();
    await picture(page, 'selected-delivery');
    await expect(recent).toHaveCount(1);
    await resume.click();
    await expect(button(page, 'Edit creation')).toBeVisible();
    await expect(page.getByText('Creation 2', { exact: true }).first()).toBeVisible();
    await button(page, 'Deselect').click();
    await button(page, 'Home screen').click();
    await expect(resume).toContainText('Friend’s home');
    await expect(resume.locator('svg path').first()).toHaveAttribute('d', portrait!);
});
