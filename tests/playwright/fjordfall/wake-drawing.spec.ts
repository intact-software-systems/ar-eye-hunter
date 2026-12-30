import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    worldFile
} from './studio-controls.ts';

test('wake my boot from paper, cancel, then keep just one moving copy offline', async ({ page }) => {
    await page.goto('/#studio');
    const wake = button(page, 'Pose');
    await expect(wake).toBeHidden();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await picture(page, 'boot-paper');
    const original = (await worldFile(page)).world;
    await button(page, 'Close').click();
    await button(page, 'More tools').click();
    await expect(wake).toBeInViewport({ ratio: .99, timeout: 3000 });
    await wake.click();
    const dialog = page.getByRole('dialog', { name: 'Pose and motion' });
    await expect(dialog.getByLabel('Bob preview')).toBeVisible();
    await button(page, 'Pause preview').click();
    await picture(page, 'boot-pose');
    await button(page, 'Swing').click();
    await expect(dialog.getByLabel('Swing preview')).toBeVisible();
    await button(page, 'Back to drawing').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.sketch).not.toEqual(original.sketch);
    await button(page, 'Close').click();
    await button(page, 'Redo').click();
    const restored = (await worldFile(page)).world;
    expect(restored.sketch).toEqual(original.sketch);
    expect(restored.objects).toEqual(original.objects);
    await button(page, 'Close').click();

    await wake.click();
    await button(page, 'Spin').click();
    await expect(dialog.getByLabel('Spin preview')).toBeVisible();
    await button(page, 'Keep movement').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].sketch).toEqual(original.sketch);
    expect(world.objects[0].parts).toMatchObject([{ whole: true, ability: 'Automatic', clip: { name: 'Spin' } }]);
});

for (const mark of ['dot', 'open line', 'filled oval']) {
    test('the ' + mark + ' can change pose without motion', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/#studio');
        const canvas = page.getByLabel('Drawing canvas');
        await button(page, 'Draw mine').click();
        await button(page, 'More tools').click();
        if (mark === 'dot') {
            await canvas.click();
        }
        else {
            await button(page, mark === 'open line' ? 'Line' : 'Ellipse').click();
            const box = (await canvas.boundingBox())!;
            const cell = Math.min(box.width, box.height) / 64;
            const x = box.x + box.width / 2;
            const y = box.y + box.height / 2;
            await page.mouse.move(x - 11.5 * cell, y - 6.5 * cell);
            await page.mouse.down();
            await page.mouse.move(x + 11.5 * cell, y + 6.5 * cell);
            await page.mouse.up();
            if (mark === 'filled oval') {
                await button(page, 'Fill').click();
                await canvas.click();
                for (const name of ['Layers', 'Add layer', 'Done', 'Pencil', 'Colour #ffad3c']) {
                    await button(page, name).click();
                }
                await canvas.click();
            }
        }
        const original = (await worldFile(page)).world.sketch;
        if (mark === 'filled oval') {
            expect(original.layers).toHaveLength(2);
        }
        await button(page, 'Close').click();
        await picture(page, 'paper');
        const wake = button(page, 'Pose');
        await expect(wake).toBeInViewport({ ratio: .99 });
        await wake.click();
        const preview = page.getByLabel('Bob preview');
        await expect(page.getByText('Still pose')).toBeVisible();
        await expect(button(page, 'Play preview')).toBeInViewport();
        let still = await preview.screenshot();
        await expect.poll(async () => {
            const previous = still;
            still = await preview.screenshot();
            return still.equals(previous);
        }).toBe(true);
        await picture(page, 'first-pose');
        await button(page, 'Again').click();
        await expect.poll(async () => (await preview.screenshot()).equals(still)).toBe(false);
        await picture(page, 'next-pose');
        await button(page, 'Back to drawing').click();
        await expect(canvas).toBeVisible();
        expect((await worldFile(page)).world.sketch).toEqual(original);
    });
}

test('compare a dot with its block extrusion and keep the round depth for the whole motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'More tools').click();
    await button(page, 'Pose').click();
    const round = button(page, 'Round body');
    await expect(round).toHaveAttribute('aria-pressed', 'true', { timeout: 2000 });
    await picture(page, 'one-block-dot');
    await round.click();
    await expect(round).toHaveAttribute('aria-pressed', 'false');
    await picture(page, 'block-depth');
    await round.click();
    await button(page, 'Keep movement').click();
    // Placement archives this drawing and opens a fresh sheet.
    const source = (await worldFile(page)).world.sketch;
    expect(source.depth).toBe(6);
    await button(page, 'Close').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    const [copy] = world.objects;
    expect(copy.sketch).toEqual({ ...source, depth: 1 });
    expect(copy.parts?.[0].pivot).toBe(source.grid.findIndex(Boolean));
});

test('the first curved body stays round through Make 3D and reload until I choose block depth in Pose', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Ellipse').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x - 16 * cell, y - 10 * cell);
    await page.mouse.down();
    await page.mouse.move(x + 16 * cell, y + 10 * cell);
    await page.mouse.up();
    await button(page, 'Fill').click();
    await canvas.click();
    const paper = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();
    const round = button(page, 'Round body');
    await button(page, 'Pose').click();
    await expect(round).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Back to drawing').click();
    await button(page, 'Make 3D').click();
    await expect(page.getByText('Draft saved', { exact: true })).toBeVisible();
    await page.reload();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await expect(page.getByLabel('Shape preset')).toHaveValue('Round');
    await button(page, 'Draw').click();
    await button(page, 'More tools').click();
    await button(page, 'Pose').click();
    await expect(round).toHaveAttribute('aria-pressed', 'true');
    await round.click();
    await button(page, 'Keep movement').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.objects[0].sketch).toEqual(paper);
});

test('invite a reply from either side of the drawing by touch or keyboard', async ({ page, hasTouch }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'More tools').click();
    await button(page, 'Pose').click();
    const preview = page.getByLabel('Bob preview');
    const left = button(page, 'Turn left');
    const right = button(page, 'Turn right');
    await picture(page, 'invite');
    await expect(left).toBeInViewport({ ratio: .99 });
    await expect(right).toBeInViewport({ ratio: .99 });
    await expect(button(page, 'Keep movement')).toBeInViewport({ ratio: .99 });
    const box = (await preview.boundingBox())!;
    for (const side of [left, right]) {
        const target = (await side.boundingBox())!;
        expect(target.width).toBeCloseTo(box.width / 2, 0);
        expect(target.height).toBeCloseTo(box.height, 0);
        await side.hover();
        await expect(side).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    // Compare the model without the changing keyboard focus and hover rings on the arrows.
    const pose = () => page.screenshot({ clip: { ...box, x: box.x + 44, width: box.width - 88 } });
    if (hasTouch) {
        await left.tap();
    }
    else {
        await left.click();
    }
    await expect(page.getByText('Facing left')).toBeVisible();
    await picture(page, 'left');
    const first = await pose();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText('Facing right')).toBeVisible();
    await expect.poll(async () => (await pose()).equals(first)).toBe(false);
    await picture(page, 'right');
    const facingRight = await pose();
    await button(page, 'Again').click();
    await expect(page.getByText('Facing right')).toBeVisible();
    await expect.poll(async () => (await pose()).equals(facingRight)).toBe(false);
    await picture(page, 'again');
    await button(page, 'Again').click();
    await expect.poll(async () => (await pose()).equals(facingRight)).toBe(true);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await pose()).equals(first)).toBe(true);
    await button(page, 'Play preview').click();
    await right.click();
    await button(page, 'Pause preview').click();
    await expect(page.getByText('Still pose')).toBeVisible();
    await button(page, 'Back to drawing').click();
    expect((await worldFile(page)).world.objects).toHaveLength(0);
});

test('paper accepts a turn before the first 3D frame and can be cancelled', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'More tools').click();
    const wake = button(page, 'Pose');
    const initial = await wake.evaluate((button: HTMLButtonElement) =>
        new Promise((resolve) => {
            button.addEventListener('click', () => {
                requestAnimationFrame(() => {
                    const dialog = document.querySelector('dialog[open][aria-label="Pose and motion"]');
                    const turn = dialog?.querySelector<HTMLButtonElement>('button[aria-label="Turn right"]');
                    turn?.click();
                    resolve({
                        paper: !!dialog?.querySelector('.wake-paper svg path'),
                        canvas: !!dialog?.querySelector('canvas'),
                        invited: !!turn
                    });
                });
            }, { once: true });
            button.click();
        })
    );
    expect(initial).toEqual({ paper: true, canvas: false, invited: true });
    await expect(page.getByText('Facing right')).toBeVisible();
    await expect(page.getByLabel('Bob preview')).toBeVisible();
    await button(page, 'Back to drawing').click();
    expect((await worldFile(page)).world.objects).toHaveLength(0);
});
