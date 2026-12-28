import { expect, test } from '@playwright/test';

import { extrude } from '../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { wholeCreation } from '../../../apps/fjordfall/src/parts/animation/animation-track.ts';
import { transportClip } from '../../../apps/fjordfall/src/parts/transport/transport-clip.ts';
import { SELF } from '../../../apps/fjordfall/src/rules/object-rule.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../apps/fjordfall/src/world/world-file.ts';
import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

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
