import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { readFile } from 'node:fs/promises';

import type { FjordWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

export function button(page: Page, name: string) {
    const label = name === 'Help'
        ? 'Guide'
        : name === 'Create'
        ? 'Create 3D'
        : name;
    const control = page.getByRole('button', { name: label, exact: true });
    if (name === 'Enter world') {
        return page.getByRole('button', {
            name: /^(Play · Enter world|Play Friend|Play · My friend|Explore world|Visit nearby|Steer it|Swim as it)$/
        });
    }
    if (name === 'Resume play') {
        return control.or(page.getByRole('button', { name: 'Resume exploring', exact: true }));
    }
    if (name === 'Start drawing' || name === 'Draw new' || name === 'Choose world') {
        const label = name === 'Choose world' ? 'Play Choose world or adventure' : 'Create ' + name;
        return control.or(page.getByRole('button', { name: label, exact: true }));
    }
    if (name === 'Place in world') {
        return control.or(page.getByRole('button', { name: 'Choose spot', exact: true }));
    }
    if (name === 'Place') {
        return control.or(page.locator('.placement-actions').getByRole('button', { name: /^(Place|Move) here$/ }));
    }
    if (
        ['Take flight', 'Start driving', 'Start walking', 'Start crawling', 'Visit building', 'Set sail'].includes(name)
    ) {
        return control.or(page.getByRole('button', { name: 'Keep here · ' + name, exact: true }));
    }
    return control;
}

/** The dialog's Choose spot moves a swimmer. The workshop behind it has a button with the same name. */
export function swimDialog(page: Page) {
    return page.getByRole('dialog', { name: 'Play in world' });
}

export async function drawInQuickWorld(page: Page, landscape: string) {
    await button(page, landscape).click();
    await button(page, 'Edit world').click();
    await page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true }).click();
}

export async function picture(page: Page, name: string) {
    await page.screenshot({ path: test.info().outputPath(name + '.png') });
}

/** Without a time, the limit of the suite's configuration holds. */
export async function place(page: Page, shownWithinMs?: number) {
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await expect(page.getByText('Place Creation 1')).toBeVisible({ timeout: shownWithinMs });
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    await expect(button(page, 'Drive')).toBeAttached({ timeout: shownWithinMs });
}
export async function worldFile(page: Page) {
    await button(page, 'Worlds').click();
    const download = page.waitForEvent('download');
    await button(page, 'Export').click();
    const file = await (await download).path();
    const world: FjordWorld = JSON.parse(await readFile(file, 'utf8'));
    return { file, world };
}

export async function drawSquare(page: Page) {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'Colour #ab74ce').click();
    await fillSquare(page);
}

export async function fillSquare(page: Page) {
    await button(page, 'More tools').click();
    await button(page, 'Rectangle').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x - 9.5 * cell, y - 9.5 * cell);
    await page.mouse.down();
    await page.mouse.move(x + 9.5 * cell, y + 9.5 * cell);
    await page.mouse.up();
    await button(page, 'Fill').click();
    await canvas.click();
}

export async function drawDragon(page: Page) {
    await drawSquare(page);
    await button(page, 'Make it magical').click();
    await button(page, 'Dragon').click();
    await button(page, 'Keep idea').click();
}

export async function drawBoot(page: Page) {
    const rect = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const scale = Math.min(rect.width, rect.height) / 64;
    function point([x, y]: number[]) {
        return [rect.x + rect.width / 2 + (x - 31.5) * scale, rect.y + rect.height / 2 + (y - 31.5) * scale] as const;
    }
    async function stroke(path: number[][]) {
        await page.mouse.move(...point(path[0]));
        await page.mouse.down();
        for (const pixel of path.slice(1)) {
            await page.mouse.move(...point(pixel), { steps: 4 });
        }
        await page.mouse.up();
    }

    await button(page, 'Colour #ffad3c').click();
    await stroke([[17, 17], [32, 17], [31, 33], [34, 36], [44, 36], [48, 39], [49, 45], [15, 45], [17, 17]]);
    await button(page, 'Fill').click();
    await page.mouse.click(...point([21, 24]));
    await button(page, 'Colour #cc4144').click();
    await button(page, 'Brush').click();
    await stroke([[26, 25], [26, 26]]);
    await button(page, 'Colour #455366').click();
    await stroke([[16, 45], [48, 45]]);
}

export async function changePlaySpeed(page: Page, rate: '0' | '0.25' | '1') {
    await button(page, 'Play menu').click();
    await page.getByRole('combobox', { name: 'Play speed' }).selectOption(rate);
}

export async function placementPrecision(page: Page) {
    await button(page, 'More tools').click();
    await page.getByText('Advanced', { exact: true }).click();
}

export function worldName(page: Page) {
    return button(page, 'Worlds').locator('.world-name');
}
