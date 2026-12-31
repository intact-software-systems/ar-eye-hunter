import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { hasDrawingAndWater } from './rendering-checks.ts';
import { button, picture, worldFile } from './studio-controls.ts';

test.beforeEach(async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
});

async function bar(page: Page, axis: 'horizontal' | 'vertical') {
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Line').click();
    await button(page, axis === 'horizontal' ? 'Colour #5d83da' : 'Colour #f56726').click();
    const rect = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const cell = Math.min(rect.width, rect.height) / 64;
    const x = rect.x + rect.width / 2 + cell / 2;
    const y = rect.y + rect.height / 2 + cell / 2;
    const dx = axis === 'horizontal' ? 3 * cell : 0;
    const dy = axis === 'vertical' ? 2 * cell : 0;
    await page.mouse.move(x - dx, y - dy);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy);
    await page.mouse.up();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await page.getByRole('slider', { name: 'Thickness', exact: true }).press('Home');
}

const sizes = [
    { width: 480, height: 320 },
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 820, height: 1180 },
    { width: 1366, height: 768 },
    { width: 568, height: 320 }
];

async function checkWingControls(page: Page, state: 'editing' | 'paired') {
    const dialog = page.getByRole('dialog', { name: 'Combine drawings' });
    for (const size of sizes) {
        await page.setViewportSize(size);
        await picture(page, state + '-' + size.width);
        await expect(dialog.getByRole('status')).toBeInViewport({ ratio: 1 });
        const textOverflow = await dialog.getByRole('status').evaluate((node) => {
            const text = document.createRange();
            text.selectNodeContents(node);
            return text.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom;
        });
        expect.soft(textOverflow, String(size.width)).toBeLessThanOrEqual(1);
        await expect(button(page, state === 'paired' ? 'Attach pair' : 'Attach part')).toBeInViewport({ ratio: 1 });
        const overflow = await dialog.evaluate((node) =>
            Math.max(node.scrollWidth - node.clientWidth, node.scrollHeight - node.clientHeight)
        );
        expect(overflow).toBeLessThanOrEqual(1);
    }
}

test('the wing hint leaves room for the original drawing reminder when editing', async ({ page }) => {
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Place in world',
            'Place',
            'Build tools',
            'Edit creation',
            'Parts',
            'Combine'
        ]
    ) {
        await button(page, name).click();
    }
    await page.getByLabel('Copy from').selectOption({ label: 'Wing · Kit' });
    await expect(page.getByRole('dialog').getByRole('status')).toContainText('Save as new');
    await checkWingControls(page, 'editing');
});

test('pairing uses the picture edges while Front places one wing on the painted face', async ({ page }) => {
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Parts', 'Combine', 'Wing']) {
        await button(page, name).click();
    }
    const dialog = page.getByRole('dialog', { name: 'Combine drawings' });
    const hint = dialog.getByRole('status');
    const front = button(page, 'Front');
    await expect(front).toContainText('Fits');
    await expect(front).toHaveAttribute('aria-pressed', 'false');
    await expect(hint).toContainText(/left and right edges.*Front.*painted side.*Interact/);
    await button(page, 'Pair wings').click();
    await checkWingControls(page, 'paired');
    await button(page, 'Left').click();
    await button(page, 'Test pivot').click();
    await expect(button(page, 'Test pivot')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Attach pair')).toBeEnabled();
    await front.click();
    await expect(button(page, 'Test pivot')).toHaveAttribute('aria-pressed', 'false');
    await expect(button(page, 'Attach part')).toBeEnabled();
    await expect(front).toHaveAttribute('aria-pressed', 'true');
    await expect(front).not.toContainText('Fits');
    await expect(button(page, 'Pair wings')).toHaveCount(0);
    await expect(hint).toContainText(/drag.*Interact/i);
});

test('fit a saved wing and test its pivot before attaching', async ({ page }) => {
    await bar(page, 'horizontal');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
    await bar(page, 'vertical');
    await button(page, 'Parts').click();
    await button(page, 'Combine').click();
    await button(page, 'Full').click();
    await button(page, 'Right').click();
    await expect(button(page, 'Right')).toHaveAccessibleDescription('Fits here');
    const attach = button(page, 'Attach part');
    await picture(page, 'portrait');
    await expect(attach).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 568, height: 320 });
    await picture(page, 'landscape');
    await expect(attach).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Fixed')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Hinge')).toHaveAccessibleDescription('Suggested pivot', { timeout: 2000 });
    await button(page, 'Hinge').click();
    await expect(button(page, 'Hinge')).toHaveAttribute('aria-pressed', 'true');
    const model = page.getByLabel('Invention preview');
    const original = await model.screenshot();
    const pose = button(page, 'Test pivot');
    await pose.press('Enter');
    await expect.poll(async () => original.equals(await model.screenshot())).toBe(false);
    await picture(page, 'hinge');
    await button(page, 'Centre').click();
    await expect(pose).toHaveAttribute('aria-pressed', 'false');
    await pose.click();
    await button(page, 'Turn view').click();
    await picture(page, 'centre');
    await button(page, 'Hinge').click();
    await button(page, 'Nudge forward').click();
    await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
    await expect(attach).toBeDisabled();
    await expect(pose).toBeDisabled();
    await button(page, 'Reset').click();
    await expect(attach).toBeEnabled();
    await button(page, 'Half').click();
    await button(page, 'Nudge up').press('Enter');
    await pose.click();
    await picture(page, 'half');
    await attach.click();
    await expect(page.getByLabel('Part name')).toHaveValue('Creation 1');
    await button(page, 'Flap').click();
    await button(page, 'Place in world').click();
    await button(page, 'Road').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const [donor, base] = (await worldFile(page)).world.objects;
    expect(donor.parts).toBeUndefined();
    expect(donor.sketch.grid.filter(Boolean)).toEqual(Array(7).fill(6));
    const joint = 31 * 64 + 33;
    expect(base.parts).toMatchObject([{
        pivot: joint,
        axis: 'y',
        blocks: [joint, joint + 1, joint + 2, joint + 3],
        clip: { name: 'Flap' }
    }]);
    expect(base.sketch.grid[joint - 1]).toBe(3);
    expect(base.sketch.overrides).toEqual({ [joint]: 6, [joint + 1]: 6, [joint + 2]: 6, [joint + 3]: 6 });
});

test('equip a trout with wings and wheels offline', async ({ page, browserName }) => {
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Parts']) {
        await button(page, name).click();
    }
    await picture(page, 'parts');
    await button(page, 'Wings').click();
    await expect(page.getByLabel('Fly preview')).toBeInViewport({ ratio: .95 });
    await button(page, 'Berry').click();
    await button(page, 'Berry').press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
    await expect(button(page, 'Aqua')).toBeFocused();
    await expect(button(page, 'Berry').getByText('✓')).toBeVisible({ timeout: 2000 });
    await expect(button(page, 'Aqua').getByText('✓')).toHaveCount(0);
    await expect(button(page, 'Keep Fly')).toBeEnabled();
    await picture(page, 'wings');
    await button(page, 'Keep Fly').click();
    await button(page, 'Undo').click();
    await button(page, 'Wings').click();
    await expect(button(page, 'Berry')).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('dialog', { name: 'Wings' }).getByRole('button', { name: 'Cancel' }).click();
    await button(page, 'Redo').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const before = (await worldFile(page)).world.objects[0];
    await button(page, 'Close').click();
    await button(page, 'Build tools').click();
    await button(page, 'Edit creation').click();
    await button(page, 'Parts').click();
    await button(page, 'Wings').click();
    await expect(button(page, 'Berry')).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('dialog', { name: 'Wings' }).getByRole('button', { name: 'Cancel' }).click();
    await page.setViewportSize({ width: 568, height: 320 });
    await button(page, 'Wheels').press('Enter');
    await button(page, 'Aqua').click();
    const drive = page.getByLabel('Drive preview');
    await expect(drive).toBeInViewport({ ratio: .95 });
    for (const size of sizes) {
        await page.setViewportSize(size);
        await expect.poll(async () =>
            page.evaluate(hasDrawingAndWater, {
                bytes: (await drive.screenshot()).toString('base64'),
                drawing: 'trout' as const,
                minimumWater: 0
            })
        ).toBe(true);
        await picture(page, 'wheels-' + size.width);
        for (const name of ['Resume preview', 'Keep Drive']) {
            await expect(button(page, name)).toBeInViewport({ ratio: .99 });
        }
        const trailer = button(page, 'Attach trailer');
        const visibleBottom = await trailer.evaluate((node) =>
            new Promise<number>((resolve) => {
                const observer = new IntersectionObserver(([entry]) => {
                    observer.disconnect();
                    resolve(entry.intersectionRect.bottom);
                });
                observer.observe(node);
            })
        );
        const keep = (await button(page, 'Keep Drive').boundingBox())!;
        expect(visibleBottom, String(size.width)).toBeLessThanOrEqual(keep.y + 1);
        await trailer.scrollIntoViewIfNeeded();
        await expect(trailer).toBeInViewport({ ratio: .99 });
    }
    const still = await drive.screenshot();
    await button(page, 'Resume preview').click();
    await expect.poll(async () => still.equals(await drive.screenshot())).toBe(false);
    await picture(page, 'driving');
    await button(page, 'Keep Drive').click();
    await button(page, 'Apply changes').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    const model = world.objects[0];
    expect(model.id).toBe(before.id);
    expect(model.sketch).toEqual(before.sketch);
    expect(model.abilities?.enabled).toEqual(expect.arrayContaining(['Fly', 'Drive']));
    expect(model.travelDesign).toMatchObject({
        wings: { asset: 'feather-wing', tint: 0xff3399 },
        wheels: { asset: 'spoke-wheel', tint: 0x41e3d1 }
    });
});

test('a rejected wheel design explains the failure next to Keep without scrolling', async ({ page }) => {
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Parts', 'Wheels']) {
        await button(page, name).click();
    }
    await page.setViewportSize({ width: 480, height: 320 });
    const keep = button(page, 'Keep Drive');
    await expect(keep).toBeEnabled();
    await page.evaluate(() => {
        const encode = TextEncoder.prototype.encode;
        TextEncoder.prototype.encode = function (value) {
            if (value?.includes('"draft":') && value.includes('"wheels":')) {
                return new Uint8Array(5 * 1024 * 1024);
            }
            return encode.call(this, value);
        };
    });
    await keep.click();
    const alert = page.getByRole('dialog').getByRole('alert');
    await expect(alert).toContainText('exceed');
    await picture(page, 'rejected');
    await expect(alert).toBeInViewport({ ratio: .99, timeout: 2000 });
    await expect(keep).toBeInViewport({ ratio: .99 });
});
