import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    picture,
    place
} from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

async function leftHanded(page: Page) {
    const left = page.getByRole('checkbox', { name: 'Left-handed play' });
    await expect(left).toBeEnabled({ timeout: 2000 });
    await left.check();
    await page.getByLabel('Stick size').selectOption('132');
    await page.getByLabel('Action size').selectOption('56');
    await expect(page.getByText('Touch controls saved on this device.')).toBeVisible();
}
async function verifyLayout(page: Page, action: string) {
    const stick = button(page, 'Movement stick');
    const control = button(page, action);
    await expect(stick).toBeInViewport({ ratio: 1 });
    await expect(control).toBeInViewport({ ratio: 1 });
    const rect = (await stick.boundingBox())!;
    const box = (await control.boundingBox())!;
    expect(rect.width).toBe(132);
    expect(box.height).toBeGreaterThanOrEqual(56);
    expect(box.x + box.width).toBeLessThan(rect.x);
    await control.click({ trial: true });
    await stick.click({ trial: true });
}
test('home touch settings persist into the lagoon and reset from Worlds', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    await leftHanded(page);
    await picture(page, 'touch-settings');
    if (page.viewportSize()!.width > 900) {
        await page.setViewportSize({ width: 390, height: 844 });
    }
    await page.reload();
    await button(page, 'Explore lagoon').click();
    await verifyLayout(page, 'Camera');
    await button(page, 'Follow fish').click();
    await button(page, 'Return to shore').click();
    await button(page, 'Back home').click();
    await button(page, 'Start drawing').click();
    await openEditorSettings(page);

    await expect(page.getByLabel('Left-handed play')).toBeChecked();
    await button(page, 'Reset touch controls').click();
    await expect(page.getByText('Touch controls saved on this device.')).toBeVisible();
    await page.reload();
    await openEditorSettings(page);

    await expect(page.getByLabel('Left-handed play')).not.toBeChecked();
    await expect(page.getByLabel('Stick size')).toHaveValue('108');
    await expect(page.getByLabel('Action size')).toHaveValue('44');
});
test('Rescue shows how to hold Gas and releases it after rotation', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Rescue in a car').click();
    const gas = button(page, 'Gas');
    for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
        await page.setViewportSize(size);
        await expect(gas).toBeInViewport({ ratio: 1 });
        await expect(gas).toHaveText('Hold Gas', { useInnerText: true });
        await expect(gas).toHaveAccessibleDescription(/hold.*accelerate/i);
        expect(await gas.boundingBox()).toMatchObject({ width: 44, height: 44 });
    }
    await gas.hover();
    await page.mouse.down();
    const speed = page.getByText(/^\d+ km\/h$/);
    await expect(speed).toHaveText(/^[1-9]/);
    await page.mouse.up();
    await expect(speed).toHaveText('0 km/h');
});

test('large left-handed driving controls work in both orientations', async ({ page }) => {
    if (page.viewportSize()!.width > 900) {
        await page.setViewportSize({ width: 320, height: 568 });
    }
    await page.goto('/#studio');
    await openEditorSettings(page);

    await leftHanded(page);
    await button(page, 'Close').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Drive').click();
    await button(page, 'Keep ability').click();
    await button(page, 'Enter world').click();
    await button(page, 'Drive Creation 1').click();
    const view = page.viewportSize()!;
    for (const size of [view, { width: view.height, height: view.width }]) {
        await page.setViewportSize(size);
        for (const action of ['Gas', 'Brake', 'Lights', 'Honk', 'Camera', 'Exit Creation 1']) {
            await verifyLayout(page, action);
        }
        await picture(page, size.width < size.height ? 'left-drive' : 'left-drive-wide');
    }
    await button(page, 'Lights').click();
    await expect(page.getByText('Lights on')).toBeVisible();
    await button(page, 'Exit Creation 1').click();
});

test('size choices have full touch targets', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    for (const name of ['Stick size', 'Action size', 'Graphics quality']) {
        const select = page.getByLabel(name);
        await expect(select).toBeVisible();
        expect.soft((await select.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await select.scrollIntoViewIfNeeded();
        await picture(page, name);
        expect(
            await select.evaluate((element) => {
                const rect = element.getBoundingClientRect();
                return [rect.top + 3, rect.bottom - 3].every((y) =>
                    document.elementFromPoint(rect.left + rect.width / 2, y) === element
                );
            })
        ).toBe(true);
    }
});

test('largest stick stays clear of hints and quick build on a short screen', async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.goto('/#studio');
    await openEditorSettings(page);

    await leftHanded(page);
    await button(page, 'Close').click();
    await button(page, 'Enter world').click();
    const stick = button(page, 'Movement stick');
    await expect(stick).toBeVisible();
    const rect = (await stick.boundingBox())!;
    const hint = (await button(page, 'Show controls').boundingBox())!;
    const quick = (await button(page, 'Quick build').boundingBox())!;
    expect(quick.y + quick.height).toBeLessThanOrEqual(hint.y);
    expect(quick.y).toBeGreaterThanOrEqual(62);
    expect(hint.y + hint.height).toBeLessThanOrEqual(rect.y);
    await button(page, 'Show controls').click();
    await expect(button(page, 'Hide controls')).toBeVisible();
    const openQuick = (await button(page, 'Quick build').boundingBox())!;
    expect(openQuick.y + openQuick.height).toBeLessThanOrEqual(rect.y);
    await button(page, 'Quick build').click({ trial: true });
    await stick.click({ trial: true });
    await picture(page, 'short-touch');
});

test('session controls survive a world switch when device storage is unavailable', async ({ page }) => {
    await page.addInitScript(() => {
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (name, version) {
            if (name.includes('fjordfall-controls')) {
                throw Error('Unavailable');
            }
            return open.call(this, name, version);
        };
    });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Left-handed play').check();
    await expect(page.getByText(/These controls last for this session/)).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await button(page, 'Edit world').click();
    await openEditorSettings(page);

    await expect(page.getByLabel('Left-handed play')).toBeChecked({ timeout: 1000 });
});
