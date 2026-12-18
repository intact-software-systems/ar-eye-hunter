import { expect, test, type Page } from '@playwright/test';

import { createTrout } from '../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import { button, picture, worldFile } from './studio-controls.ts';

test.beforeEach(async ({ page }) => {
    const world = { ...createWorld('bay'), sketch: createTrout() };
    const amber = { ...createObject(world, 'amber', { x: 0, z: 7.6 }), name: 'Amber', scale: .5 };
    const topaz = { ...createObject(world, 'topaz', { x: .5, z: 3 }), name: 'Topaz', scale: .5 };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'signal.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects: [amber, topaz] }))
    });
});

async function preview(page: Page, label: string) {
    for (const name of ['Amber', 'Trace signal', 'Signal to Topaz']) {
        await button(page, name).click();
    }
    await page.getByLabel('Signal response').selectOption({ label });
}

async function expectReadableSignal(page: Page, message: string) {
    const status = page.getByText(message, { exact: true });
    await expect(status).toBeVisible({ timeout: 3000 });
    const covering = await status.evaluate((element) => {
        const text = element.getBoundingClientRect();
        return Array.from(document.querySelectorAll('button')).filter((button) => {
            const rect = button.getBoundingClientRect();
            return rect.left < text.right && rect.right > text.left && rect.top < text.bottom && rect.bottom > text.top;
        }).map((button) => button.getAttribute('aria-label') ?? button.textContent);
    });
    expect(covering).toEqual([]);
}

test('trace a signal to another drawing, revisit offline and light the selected recipient', async ({ page }) => {
    await preview(page, 'Flash lights');
    await expect(page.getByText('When I interact, flash the lights on Topaz.', { exact: true })).toBeVisible();
    await picture(page, 'preview');
    await button(page, 'Connect signal').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await button(page, 'Amber').click();
    const name = 'Switch Amber to Topaz · Flash lights';
    await expect(page.getByRole('img', { name })).toBeVisible();
    await expect(button(page, name)).toBeInViewport();
    await picture(page, 'signal');
    await button(page, 'Enter world').click();
    await button(page, 'Interact with Amber').click();
    await expectReadableSignal(page, 'Signal sent to Topaz');
    await picture(page, 'signal-received');
    await button(page, 'Edit world').click();
    const saved = await worldFile(page);
    expect(saved.world.objects[0].rules).toMatchObject([
        { trigger: 'Interact', actions: [{ kind: 'Flash lights', target: 'topaz' }] }
    ]);
});

test('trace a movement signal and turn the receiving drawing on and off', async ({ page }) => {
    for (const name of ['Topaz', 'Animate', 'Hinge', 'Fit hinge']) {
        await button(page, name).click();
    }
    await preview(page, 'Toggle · Whole creation · Hinge');
    await expect(page.getByText('When I interact, toggle Whole creation on Topaz.', { exact: true })).toBeVisible();
    await button(page, 'Connect signal').click();
    await button(page, 'Enter world').click();
    const trigger = button(page, 'Interact with Amber');
    await trigger.click();
    await expectReadableSignal(page, 'Topaz · On');
    await picture(page, 'movement');
    await trigger.click();
    await expect(page.getByText('Topaz · Off', { exact: true })).toBeVisible();
});
