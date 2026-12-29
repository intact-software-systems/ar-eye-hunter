import { expect, test } from '@playwright/test';
import { button, picture } from './studio-controls.ts';

test('zoom into the crowded shell trail and guide both ways', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Build', 'Games', 'Sandbox', 'Enter world']) {
        await button(page, name).click();
    }
    for (const name of ['Singing Cove', 'Shell Harbour']) {
        await button(page, 'Map').click();
        await expect(button(page, 'Nearby')).toHaveAttribute('aria-pressed', 'true', { timeout: 1500 });
        await page.getByLabel('Landmark').selectOption({ label: name });
        await picture(page, name === 'Singing Cove' ? 'cove-map' : 'harbour-map');
        await button(page, 'Guide me').click();
        await expect(page.getByLabel('Waypoint directions')).toContainText(name);
    }
});

test('pick a moving creation, mark the lagoon and clear the directions', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Bring to life',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Follow fish')).toBeVisible();
    const open = button(page, 'Map');
    if (test.info().project.name === 'phone') {
        await page.setViewportSize({ width: 667, height: 375 });
        await expect(open).toBeVisible();
        const mapBox = (await open.boundingBox())!;
        const followBox = (await button(page, 'Follow fish').boundingBox())!;
        expect(mapBox.x).toBeGreaterThan(667 / 2);
        expect(mapBox.y).toBeLessThan(24);
        expect(mapBox.x).toBeGreaterThanOrEqual(followBox.x + followBox.width);
        await page.setViewportSize({ width: 390, height: 844 });
    }
    await expect(open).toBeVisible({ timeout: 1500 });
    await open.click();
    const map = page.getByRole('dialog', { name: 'Exploration map' });
    await expect(map).toBeVisible();
    await expect(map.getByText('You', { exact: true })).toBeVisible();
    const places = map.getByLabel('Landmark');
    await expect(places).toContainText('Dock');
    await expect(places).toContainText('Cabin');
    await expect(places).toContainText('Big rock by the shell');
    await places.selectOption({ label: 'Creation 1' });
    await button(page, 'Nearby').click();
    await picture(page, 'exploration-map');
    await button(page, 'Guide me').click();
    const guide = page.getByLabel('Waypoint directions');
    await expect(guide).toContainText('Creation 1');
    await page.keyboard.press('m');
    await expect(map).toBeVisible();
    await map.getByLabel('World map').click({ position: { x: 53, y: 42 } });
    await button(page, 'Guide me').click();
    await expect(guide).toContainText('Map pin');
    await button(page, 'Clear waypoint').click();
    await expect(guide).toHaveCount(0);
    await open.click();
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
    await button(page, 'Follow fish').click();
    await expect(button(page, 'Return to shore')).toBeVisible();
});

test('follow bridge directions from the avatar, including in third person', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Enter world').click();
    await button(page, 'Camera').click();
    await button(page, 'Map').click();
    await page.getByLabel('Landmark').selectOption({ label: 'Bridge' });
    await button(page, 'Guide me').click();
    const guide = page.getByLabel('Waypoint directions');
    await expect(guide).toHaveText('Bridge · Ahead · 24 m');
    await page.keyboard.down('w');
    await expect(guide).toHaveText(/Bridge · Ahead · 2[0-2] m/);
    await page.keyboard.up('w');
    await picture(page, 'guide');
    await button(page, 'Edit world').click();
    await button(page, 'Enter world').click();
    await expect(guide).toHaveCount(0);
});

test('tap the bridge marker or place a keyboard pin, with reachable controls after rotation', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Enter world').click();
    await button(page, 'Map').click();
    const canvas = page.getByLabel('World map');
    const box = (await canvas.boundingBox())!;
    await canvas.click({ position: { x: 12, y: 50 } });
    await expect(button(page, 'Guide me')).toBeDisabled({ timeout: 1200 });
    await expect(page.getByText('Outside the cove. Choose a point closer to the bridge.')).toBeVisible();
    await canvas.click({ position: { x: box.width / 2, y: box.height * 28 / 60 } });
    const places = page.getByLabel('Landmark');
    await expect(places.locator('option:checked')).toHaveText('Bridge', { timeout: 1200 });
    await expect(places.getByRole('option', { name: 'Bridge', exact: true })).toHaveCount(1, { timeout: 1000 });
    await canvas.press('ArrowLeft');
    await expect(places.locator('option:checked')).toHaveText('Map pin');
    if (test.info().project.name === 'phone') {
        await page.setViewportSize({ width: 844, height: 390 });
        await expect(button(page, 'Guide me')).toBeInViewport({ ratio: 1, timeout: 1200 });
        await expect(canvas).toBeInViewport({ ratio: .95 });
    }
    await button(page, 'Guide me').click();
    await expect(page.getByLabel('Waypoint directions')).toContainText('Map pin');
});

test('save a private pin, reload, navigate back and forget it', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Enter world').click();
    await button(page, 'Map').click();
    await button(page, 'Mark here').click({ timeout: 1500 });
    const name = page.getByLabel('Pin name');
    await name.fill('Camp');
    await button(page, 'Save pin').click();
    const places = page.getByLabel('Landmark');
    await expect(places).toContainText('★ Camp');
    await picture(page, 'saved-pin');
    await button(page, 'Guide me').click();
    await expect(page.getByLabel('Waypoint directions')).toHaveText('★ Camp · Arrived');
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'Map').click();
    await expect(places).toContainText('★ Camp');
    const surface = page.getByLabel('World map');
    const bounds = (await surface.boundingBox())!;
    await surface.click({ position: { x: bounds.width / 2, y: bounds.height * 52 / 60 } });
    await expect(places.locator('option:checked')).toHaveText('★ Camp', { timeout: 1200 });
    await button(page, 'Remove pin').click();
    await button(page, 'Keep pin').click();
    await expect(places).toContainText('★ Camp');
    await button(page, 'Remove pin').click();
    await button(page, 'Confirm removal').click();
    await expect(places).not.toContainText('★ Camp');
    await button(page, 'Back').click();
    await button(page, 'Map').click();
    await expect(places).not.toContainText('★ Camp');
});

test('a pending pin save cannot overwrite a newer selection', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Enter world').click();
    await button(page, 'Map').click();
    await button(page, 'Mark here').click();
    await page.getByLabel('Pin name').fill('Home');
    await page.evaluate(async () => {
        const acquired = Promise.withResolvers<void>();
        const held = Promise.withResolvers<void>();
        document.addEventListener('unlock-pins', () => held.resolve(), { once: true });
        void navigator.locks.request('fjordfall-pins', () => {
            acquired.resolve();
            return held.promise;
        });
        await acquired.promise;
    });
    await button(page, 'Save pin').click();
    const places = page.getByLabel('Landmark');
    await places.selectOption({ label: 'Bridge' });
    await page.evaluate(() => document.dispatchEvent(new Event('unlock-pins')));
    await expect(places).toContainText('★ Home');
    await expect(places.locator('option:checked')).toHaveText('Bridge', { timeout: 1200 });
    await button(page, 'Save this spot').click();
    await page.getByLabel('Pin name').fill('home');
    await button(page, 'Save pin').click();
    await expect(page.getByRole('alert')).toContainText('different');
    await button(page, 'Cancel').click();
    await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 1200 });
    await button(page, 'Guide me').click();
    await expect(page.getByLabel('Waypoint directions')).toContainText('Bridge');
});

test('guide back to the real shore spawn after releasing a fish', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Bring to life',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish',
            'Map'
        ]
    ) {
        await button(page, name).click();
    }
    await page.getByLabel('Landmark').selectOption({ label: 'Spawn' });
    await button(page, 'Guide me').click();
    await expect(page.getByLabel('Waypoint directions')).toHaveText('Spawn · Arrived', { timeout: 1800 });
});

test('inspect a distant landmark then return to Nearby without moving the waypoint', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Enter world', 'Map', 'Nearby']) {
        await button(page, name).click();
    }
    const places = page.getByLabel('Landmark');
    await places.selectOption({ label: 'Far bank' });
    const target = button(page, 'Destination');
    await expect(target).toBeInViewport({ timeout: 1500 });
    await expect(page.getByText(/Destination off map/)).toBeVisible();
    await target.click();
    await expect(target).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(/You are off map/)).toBeVisible();
    await expect(page.getByText('Far bank · 0, -30')).toBeVisible();
    await picture(page, 'destination-map');
    await button(page, 'Nearby').click();
    await expect(page.getByText(/Destination off map/)).toBeVisible();
    await button(page, 'Guide me').click();
    await expect(page.getByLabel('Waypoint directions')).toHaveText('Far bank · Ahead · 40 m');
});

test('nudge a distant landmark by one metre from Nearby without jumping to the viewport edge', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Enter world', 'Map', 'Nearby']) {
        await button(page, name).click();
    }
    await page.getByLabel('Landmark').selectOption({ label: 'Far bank' });
    await page.getByLabel('World map').press('ArrowRight');
    await expect(page.getByText('Map pin · 1, -30', { exact: true })).toBeVisible({ timeout: 1000 });
    await expect(button(page, 'Destination')).toHaveAttribute('aria-pressed', 'true');
    await page.getByLabel('World map').press('Shift+ArrowUp');
    await expect(page.getByText('Map pin · 1, -40', { exact: true })).toBeVisible();
    await button(page, 'Guide me').click();
    await expect(page.getByLabel('Waypoint directions')).toHaveText('Map pin · Ahead · 50 m');
});

for (const [width, height] of [[480, 320], [320, 480]]) {
    test('touch pin and movement help keep the waypoint readable at ' + width, async ({ page, hasTouch }) => {
        test.skip(!hasTouch);
        await page.setViewportSize({ width, height });
        await page.goto('/');
        for (const step of ['Choose world', 'Archipelago', 'Map']) {
            await button(page, step).tap();
        }
        const map = page.getByRole('dialog', { name: 'Exploration map' });
        const canvas = map.getByLabel('World map');
        const guide = button(page, 'Guide me');
        await expect(canvas).toBeVisible({ timeout: 2000 });
        await expect(canvas).toBeInViewport({ ratio: 1 });
        await expect(map.getByRole('status')).toContainText(/tap.*pin/i);
        await expect(map.getByRole('status')).toBeInViewport({ ratio: 1 });
        const box = (await canvas.boundingBox())!;
        expect(box.width).toBeCloseTo(box.height, 0);
        await canvas.tap({ position: { x: box.width * .27, y: box.height * .3 } });
        await expect(guide).toBeEnabled();
        await expect(guide).toBeInViewport({ ratio: 1, timeout: 1200 });
        await guide.tap();
        await expect(button(page, 'Map')).toBeFocused();

        const directions = page.getByLabel('Waypoint directions');
        await expect(directions).toContainText('Map pin');
        const waypoint = await directions.innerText();
        await button(page, 'Map').tap();
        await expect(guide).toBeInViewport({ ratio: 1 });
        await map.getByRole('button', { name: 'Back' }).tap();
        await expect(button(page, 'Map')).toBeFocused();
        await button(page, 'Show controls').tap();
        await expect(directions).toHaveText(waypoint);
        const note = page.getByRole('note', { name: 'Movement controls' });
        await expect(note).toBeInViewport({ ratio: 1 });
        const help = (await note.boundingBox())!;
        for (const control of [directions, button(page, 'Clear waypoint'), button(page, 'Movement stick')]) {
            const target = (await control.boundingBox())!;
            expect(
                help.y + help.height <= target.y || target.y + target.height <= help.y ||
                    help.x + help.width <= target.x || target.x + target.width <= help.x
            ).toBe(true);
        }
        await button(page, 'Hide controls').tap();
        await button(page, 'Clear waypoint').tap();
        await expect(directions).toBeHidden();
    });
}

test('guide to a flying drawing above the offline return point', async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Fly now']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await button(page, 'Edit world').click();
    const name = 'W'.repeat(48);
    await button(page, 'Shape').click();
    await page.getByLabel('Object name').fill(name);
    await page.getByLabel('Object name').press('Enter');
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'Map').click();
    await page.getByLabel('Landmark').selectOption({ label: name });
    await button(page, 'Guide me').click();
    const directions = page.getByLabel('Waypoint directions');
    await expect(directions).toContainText(/↑ .* above/, { timeout: 2500 });
    await expect(directions).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Clear waypoint')).toBeInViewport({ ratio: 1 });
    await expect(directions).toContainText(name);
    await button(page, 'Free flight').click();
    await page.keyboard.down('r');
    await expect(directions).toContainText(/↓ .* below/);
    await page.keyboard.up('r');
    await button(page, 'Clear waypoint').click();
    await expect(directions).toBeHidden();
});
