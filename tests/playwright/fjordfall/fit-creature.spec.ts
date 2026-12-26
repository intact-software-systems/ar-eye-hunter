import { expect, test } from '@playwright/test';

import { button, drawBoot, drawSquare, picture, worldFile } from './studio-controls.ts';

test('a rightward drag moves the foot right on screen even after turning the drawing around', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await drawSquare(page);
    for (const name of ['Make 3D', 'Parts', 'Combine']) {
        await button(page, name).click();
    }
    await page.getByLabel('Copy from').selectOption({ label: 'Foot · Kit' });
    const marker = page.getByRole('img', { name: 'Suggested joint' });
    for (const turns of [0, 4]) {
        for (let i = 0; i < turns; i++) {
            await button(page, 'Turn view').click();
        }
        await expect(marker).toBeInViewport({ ratio: 1 });
        const { x, y, width, height } = (await marker.boundingBox())!;
        await page.mouse.move(x + width / 2, y + height / 2);
        await page.mouse.down();
        await page.mouse.move(x + width / 2 + 28, y + height / 2);
        await page.mouse.up();
        await expect.poll(async () => (await marker.boundingBox())!.x).toBeGreaterThan(x);
        await button(page, 'Reset').click();
        await expect.poll(async () => (await marker.boundingBox())!.x).toBeCloseTo(x);
    }
    await button(page, 'Cancel').click();
    await expect(page.getByLabel('Edit part').getByRole('option')).toHaveCount(1);
});

test('fit a wing on a crooked boot, drag the joint and keep the chosen position', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (const name of ['Make 3D', 'Parts', 'Combine']) {
        await button(page, name).click();
    }
    const source = page.getByLabel('Copy from');
    const preview = page.getByLabel('Invention preview');
    const attach = button(page, 'Attach part');
    const marker = page.getByRole('img', { name: 'Suggested joint' });
    for (const piece of ['Ear', 'Foot', 'Wing']) {
        const label = piece + ' · Kit';
        await expect(source).toContainText(label, { timeout: 2500 });
        await source.selectOption({ label });
        await expect(attach).toBeEnabled();
        await expect(marker).toBeInViewport({ ratio: 1 });
        await picture(page, 'boot-' + piece);
    }
    const original = await preview.screenshot();
    const box = (await marker.boundingBox())!;
    async function slideUp() {
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y - 32, { steps: 4 });
        expect((await marker.boundingBox())!.y).toBeLessThan(box.y - 24);
        await page.mouse.up();
        await expect(attach).toBeEnabled();
        await expect.poll(async () => original.equals(await preview.screenshot())).toBe(false);
    }
    await slideUp();
    await button(page, 'Reset').click();
    await expect.poll(async () => original.equals(await preview.screenshot())).toBe(true);
    await slideUp();
    const moved = await preview.screenshot();
    await button(page, 'Test pivot').click();
    await expect.poll(async () => moved.equals(await preview.screenshot())).toBe(false);
    await picture(page, 'boot-flap');
    for (const name of ['Attach part', 'Undo', 'Redo', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    const parts = world.objects[0].parts!;
    expect(parts).toMatchObject([{ name: 'Wing', locked: false }]);
    expect(parts[0].blocks).toContain(parts[0].pivot);
});

test('offer a second wing and undo both as one attachment', async ({ page }) => {
    await drawSquare(page);
    for (const name of ['Make 3D', 'Parts', 'Combine']) {
        await button(page, name).click();
    }
    await page.getByLabel('Copy from').selectOption({ label: 'Wing · Kit' });
    await button(page, 'Pair wings').click({ timeout: 3000 });
    await picture(page, 'pair');
    await button(page, 'Attach pair').click();
    const parts = page.getByLabel('Edit part').getByRole('option');
    await expect(parts).toHaveCount(3);
    await button(page, 'Undo').click();
    await expect(parts).toHaveCount(1);
    await button(page, 'Redo').click();
    await expect(parts).toHaveCount(3);
});

test('a blocked opposite wing leaves the first wing untouched', async ({ page }) => {
    await drawSquare(page);
    for (const name of ['Make 3D', 'Parts', 'Combine']) {
        await button(page, name).click();
    }
    const source = page.getByLabel('Copy from');
    await source.selectOption({ label: 'Wing · Kit' });
    await button(page, 'Attach part').click();
    await button(page, 'Combine').click();
    await source.selectOption({ label: 'Wing · Kit' });
    const attach = button(page, 'Attach part');
    await expect(attach).toBeEnabled();
    await button(page, 'Pair wings').click();
    await expect(button(page, 'Attach pair')).toBeDisabled();
    await expect(page.getByRole('alert')).toContainText('Other wing');
    await button(page, 'Cancel').click();
    await expect(page.getByLabel('Edit part').getByRole('option')).toHaveCount(2);
});

test('rotate the part independently and tap beside its joint to shift the snap', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await drawSquare(page);
    for (const name of ['Make 3D', 'Parts', 'Combine']) {
        await button(page, name).click();
    }
    await page.getByLabel('Copy from').selectOption({ label: 'Ear · Kit' });
    await button(page, 'Rotate part').click();
    await button(page, 'Roll 90°').click();
    const joint = page.getByRole('img', { name: 'Suggested joint' });
    const box = (await joint.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2 + 28, box.y + box.height / 2);
    await expect.poll(async () => (await joint.boundingBox())!.x).toBeGreaterThan(box.x);
    await picture(page, 'turned-ear');
    await button(page, 'Attach part').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const part = (await worldFile(page)).world.objects[0].parts![0];
    const xs = part.blocks.map((b) => b % 64);
    expect(Math.max(...xs) - Math.min(...xs) + 1).toBe(8);
});

test('four keyboard turns restore the sail after a blocked deep orientation', async ({ page }) => {
    await drawSquare(page);
    for (const name of ['Make 3D', 'Parts', 'Combine']) {
        await button(page, name).click();
    }
    await page.getByLabel('Copy from').selectOption({ label: 'Sail · Kit' });
    await button(page, 'Front').click();
    const attach = button(page, 'Attach part');
    await expect(attach).toBeEnabled();
    await button(page, 'Rotate part').press('Enter');
    const rotation = button(page, 'Turn 90°');
    const preview = page.getByLabel('Invention preview');
    const before = await preview.screenshot();
    await rotation.focus();
    await rotation.press('Enter');
    await expect(attach).toBeDisabled();
    await expect(page.getByRole('alert')).toContainText('does not fit');
    for (let i = 0; i < 3; i++) {
        await rotation.press('Enter');
    }
    await expect(attach).toBeEnabled();
    await expect.poll(async () => before.equals(await preview.screenshot())).toBe(true);
});
