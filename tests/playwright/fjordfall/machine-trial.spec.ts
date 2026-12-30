import { expect, test } from '@playwright/test';

import { extrude } from '../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { wholeCreation } from '../../../apps/fjordfall/src/parts/animation/animation-track.ts';
import { transportClip } from '../../../apps/fjordfall/src/parts/transport/transport-clip.ts';
import { SELF } from '../../../apps/fjordfall/src/rules/object-rule.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../apps/fjordfall/src/world/world-file.ts';

import { failDatabaseOpen } from './fail-database-open.ts';
import { holdWorldSave } from './hold-world-save.ts';
import { meet } from './meet-friends.ts';
import { button, picture, worldFile } from './studio-controls.ts';

test('follow a self-starting belt without repeating its name', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Build',
            'Landmarks',
            'Village',
            'Add delivery line',
            'Machines',
            'Delivery line',
            'Test machine'
        ]
    ) {
        await button(page, name).click();
    }
    const trace = page.getByRole('status', { name: 'Machine trial' });
    await picture(page, 'belt-steps');
    await expect(trace).toContainText(/Detect Parcel.*Start.*Move Parcel/, { timeout: 3000 });
    expect((await trace.innerText()).match(/Delivery line/g)).toHaveLength(1);
});

for (const route of ['clear', 'blocked']) {
    test('machine trial with ' + route + ' belt', async ({ page }) => {
        const world = createWorld('bay');
        function block(name: string, x: number, rows: string[]) {
            const sketch = extrude(rows, 8);
            return { ...createObject({ ...world, sketch }, name, { x, z: -4 }), name };
        }

        const sensor = { ...block('Sensor', -2, Array(8).fill('8888')), height: .2 };
        const base = block('Belt', 0, ['DC'.repeat(18), 'ED'.repeat(18)]);
        const tread = transportClip({ kind: 'Conveyor', axis: 'x', distance: 10 });
        const belt = { ...base, parts: [{ ...wholeCreation(base), id: 'belt', clip: tread }] };
        const arm = block('Crane', 1.6, ['44444444', '44444444', '44    44']);
        const hook = transportClip({ kind: 'Gripper', axis: 'x', distance: 30, rise: 20 });
        const crane = {
            ...arm,
            height: 1,
            parts: [{ ...wholeCreation(arm), id: 'hook', clip: hook }],
            rules: [{
                id: 'pickup',
                trigger: 'Cargo arrives' as const,
                actions: [{ kind: 'Switch on' as const, target: SELF, name: 'hook' }]
            }]
        };
        const parcel = {
            ...block('Parcel', -1.4, Array(8).fill('22244222')),
            height: .2,
            cargo: 'Lift' as const
        };
        const wall = {
            ...block('Wall', 0, Array(10).fill('1111')),
            name: 'Wall along the entire north end of the harbour',
            height: .2
        };
        const objects = [sensor, belt, crane, parcel];
        const scene = { ...world, objects: route === 'clear' ? objects : [...objects, wall] };
        expect(validateWorld(scene)).toEqual([]);

        await page.setViewportSize(route === 'blocked' ? { width: 480, height: 320 } : { width: 390, height: 844 });
        await page.goto('/#studio');
        await button(page, 'Worlds').click();
        await page.getByLabel('Import world').setInputFiles({
            name: 'line.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(scene))
        });
        for (const name of ['Sensor', 'Abilities', 'Advanced rules · 0', 'Add switch']) {
            await button(page, name).click();
        }
        await page.getByLabel('Switch trigger').selectOption('Cargo arrives');
        await page.getByRole('checkbox', { name: /Conveyor/ }).check();
        await button(page, 'Connect switch').click();
        await expect(button(page, 'Saved')).toBeVisible();
        const original = (await worldFile(page)).world;
        await button(page, 'Close').click();
        if (route === 'clear') {
            await button(page, 'Select Belt').click();
        }
        await expect(button(page, 'Test machine')).toBeVisible();
        await button(page, 'Test machine').press('Enter');
        const trace = page.getByRole('status', { name: 'Machine trial' });
        await expect(trace).toContainText('Sensor · ◉ Detect Parcel');
        await expect(trace).toContainText('Belt on → Belt moved Parcel');
        await expect(trace).toContainText(route === 'clear' ? 'Crane gripped Parcel' : 'Parcel blocked by Wall', {
            timeout: 30000
        });
        await expect(trace).toContainText('Sensor · ◉ Detect Parcel');
        await expect(button(page, 'Camera')).toHaveCount(0);
        await expect(trace).toBeInViewport({ ratio: 1 });
        await expect(button(page, 'Keep ability')).toHaveCount(0);
        await button(page, 'Edit world').press('Enter');
        await expect(button(page, 'Test machine')).toBeFocused();
        await expect(button(page, route === 'clear' ? 'Belt' : 'Sensor')).toHaveAttribute('aria-pressed', 'true');
        expect((await worldFile(page)).world).toEqual(original);
        await button(page, 'Close').click();
        await button(page, 'Undo').click();
        expect((await worldFile(page)).world.objects).toEqual(scene.objects);
        await button(page, 'Close').click();
        await button(page, 'Redo').click();
        expect((await worldFile(page)).world).toEqual(original);
    });
}

test('leave a delivery line trial and rejoin the travelling trout without changing its world', async ({ page, context }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await meet(page, 'Pebble');
    const companion = page.getByRole('dialog', { name: 'My companion' });
    await expect(companion).toContainText('Pebble');
    for (
        const name of [
            'Close',
            'Edit world',
            'Build',
            'Landmarks',
            'Village',
            'Add delivery line',
            'Machines',
            'Delivery line'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const original = (await worldFile(page)).world;
    expect(original.objects.filter((item) => item.name === 'Pebble')).toHaveLength(1);
    await button(page, 'Close').click();
    const bounce = button(page, 'Bounce');
    await bounce.click();
    await expect(bounce).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Undo').click();
    await expect(bounce).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Test machine').click();
    await expect(page.getByRole('status', { name: 'Machine trial' })).toContainText(/Start.*Move Parcel/);
    await button(page, 'Edit world').click();
    await expect(button(page, 'Delivery line')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'machine-return');
    const back = page.getByRole('navigation').getByRole('button', { name: /^Back/ });
    await expect.soft(back).toHaveAccessibleName('Back to draft', { timeout: 1000 });
    await expect.soft(back).toHaveText('Back to draft', { timeout: 1000 });
    await back.click();
    await expect(page.getByText('Draft saved', { exact: true })).toBeVisible();
    await picture(page, 'draft');
    await expect(button(page, 'My companion')).toBeHidden();
    await button(page, 'Build').click();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
    await expect(companion).toContainText('Pebble');
    await expect(button(page, 'Send home')).toBeVisible();
    await picture(page, 'live');
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.reload();
    expect((await worldFile(page)).world).toEqual(original);
    for (const name of ['Close', 'Enter world', 'My companion']) {
        await button(page, name).click();
    }
    await expect(companion).toContainText('Pebble');
    await expect(button(page, 'Send home')).toBeVisible();
});

test('discarding conveyor edits restores my private drawing without keeping an edited copy', async ({ page, context }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    const name = page.getByLabel('Object name');
    await name.fill('Private trout');
    await name.press('Enter');
    await expect(page.getByText('Draft saved', { exact: true })).toBeVisible();
    for (const action of ['Build', 'Landmarks', 'Village', 'Add delivery line', 'Machines', 'Delivery line']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const original = (await worldFile(page)).world;
    await button(page, 'Close').click();
    await page.evaluate(holdWorldSave, false);
    await button(page, 'Edit creation').click();
    await expect(name).toHaveValue('Delivery line');
    await expect(button(page, 'Saving')).toBeDisabled();
    await failDatabaseOpen(page, 'fjordfall-workspaces', 'until-restored');
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(button(page, 'Check draft')).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('restore-storage')));
    await button(page, 'Retry draft save').click();
    const editing = button(page, 'Editing');
    await expect(editing).toHaveText('Editing');

    await name.fill('Wrong belt');
    await name.press('Enter');
    const discard = button(page, 'Discard edits');
    for (const [width, height] of [[844, 390], [390, 844], [320, 568]]) {
        await page.setViewportSize({ width, height });
        await button(page, width > height ? 'Powers' : 'Paint').click();
        for (const action of [editing, discard]) {
            await expect(action).toBeInViewport({ ratio: .99 });
            expect(
                await action.evaluate((node) => {
                    const bounds = node.getBoundingClientRect();
                    return node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight &&
                        bounds.width >= 44 && bounds.height >= 44;
                })
            ).toBe(true);
        }
        await picture(page, 'edit-' + width);
    }
    await editing.click();
    await expect(button(page, 'Save world')).toBeVisible();
    await button(page, 'Close').click();
    await discard.click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.reload();
    expect((await worldFile(page)).world).toEqual(original);
    await button(page, 'Close').click();
    await button(page, 'Back to draft').click();
    await expect(name).toHaveValue('Private trout');
    await expect(page.getByText('Draft saved', { exact: true })).toBeVisible();
});

test('the route from Build to the draft stays readable on small screens', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Build']) {
        await button(page, name).click();
    }
    const back = button(page, 'Back to draft');
    for (const [width, height] of [[320, 568], [568, 320], [820, 1180]]) {
        await page.setViewportSize({ width, height });
        await expect(back).toBeInViewport({ ratio: .99 });
        const size = await back.evaluate((node) => ({
            width: node.getBoundingClientRect().width,
            height: node.getBoundingClientRect().height,
            clipped: node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight
        }));
        expect(size.width).toBeGreaterThanOrEqual(44);
        expect(size.height).toBeGreaterThanOrEqual(44);
        expect(size.clipped).toBe(false);
        await picture(page, 'draft-return-' + width);
    }
});
