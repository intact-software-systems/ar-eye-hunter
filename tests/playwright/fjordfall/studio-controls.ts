import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { FjordWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

export function button(page: Page, name: string) {
    return page.getByRole('button', { name, exact: true });
}
export async function picture(page: Page, name: string) {
    await page.screenshot({ path: test.info().outputPath(name + '.png') });
}
export async function place(page: Page) {
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await expect(page.getByText('Place Creation 1')).toBeVisible();
    await button(page, 'Place').click();
    await expect(button(page, 'Drive')).toBeAttached();
}
export async function worldFile(page: Page) {
    await button(page, 'Worlds').click();
    const download = page.waitForEvent('download');
    await button(page, 'Export').click();
    const file = await (await download).path();
    const world: FjordWorld = JSON.parse(await readFile(file, 'utf8'));
    return { file, world };
}

export function loseGraphicsContext(node: HTMLCanvasElement) {
    const extension = node.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
    document.addEventListener('recover', () => extension.restoreContext(), { once: true });
    extension.loseContext();
}
