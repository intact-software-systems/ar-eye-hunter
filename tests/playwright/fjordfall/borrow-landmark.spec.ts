import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    worldFile
} from './studio-controls.ts';

test(
    'borrow a boathouse in Blank world and keep a hand-drawn boot attached after reopening',
    async ({ page }, info) => {
        await page.goto('/');
        for (const name of ['Choose world', 'Blank world', 'Build']) {
            await button(page, name).click();
        }
        const empty = page.getByRole('heading', { name: 'Objects · 0', exact: true });
        await expect(empty).toBeVisible();
        const viewport = page.viewportSize()!;
        if (info.project.name === 'phone') {
            await page.setViewportSize({ width: 320, height: 568 });
        }
        const trigger = button(page, 'Landmarks');
        if (info.project.name === 'desktop') {
            await trigger.press('Enter');
            await expect(button(page, 'Close')).toBeFocused();
            await page.keyboard.press('Escape');
            await page.keyboard.press('Space');
            await expect(button(page, 'Close')).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(trigger).toBeFocused();
        }
        await trigger.click();
        await expect(button(page, 'Boathouse').locator('svg')).toBeVisible();
        await button(page, 'Boathouse').click();
        await button(page, 'Cancel').click();
        await expect(empty).toBeVisible();
        if (info.project.name === 'phone') {
            await page.setViewportSize(viewport);
        }

        await button(page, 'Draw').last().click();
        await drawBoot(page);
        const draft = (await worldFile(page)).world;
        expect(draft.objects).toHaveLength(0);
        expect(draft.sketch.grid.some(Boolean)).toBe(true);
        for (const name of ['Close', 'Build', 'Landmarks', 'Boathouse', 'Place']) {
            await button(page, name).click();
        }

        await button(page, 'Build tools').click();
        await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
        await button(page, 'Make 3D').click();
        await button(page, 'Place in world').click();
        await button(page, 'More tools').click();
        await page.getByText('Snap to creation', { exact: true }).click();
        await page.getByLabel('Target face').selectOption('Front');
        await button(page, 'Preview snap').click();
        await button(page, 'Attach & place').click();
        await button(page, 'Build tools').click();
        await expect(button(page, 'Ungroup')).toBeVisible();
        await button(page, 'Undo').click();
        await expect(page.getByRole('heading', { name: 'Objects · 1', exact: true })).toBeVisible();
        await button(page, 'Redo').click();
        await expect(button(page, 'Saved')).toBeVisible();

        await page.reload();
        const { world } = await worldFile(page);
        expect(world.terrain?.landscape).toBe('Blank world');
        expect(world.objects).toHaveLength(2);
        const [boathouse, boot] = world.objects;
        expect(boathouse.name).toContain('Boathouse');
        expect(boathouse.sketch.grid.some(Boolean)).toBe(true);
        expect(boot.sketch.grid).toEqual(draft.sketch.grid);
        expect(boot.z).toBeGreaterThan(boathouse.z);
        expect(boathouse.group).toBe(boathouse.id);
        expect(boot.group).toBe(boathouse.id);
    }
);
