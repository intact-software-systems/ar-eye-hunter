import {
    expect,
    test,
    type Page
} from '@playwright/test';
import sharp from 'sharp';
import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

async function drawKey(page: Page) {
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const step = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2 - 31.5 * step, y = box.y + box.height / 2 - 31.5 * step;
    async function stroke([left, top]: number[], [right, bottom]: number[]) {
        await page.mouse.move(x + left * step, y + top * step);
        await page.mouse.down();
        await page.mouse.move(x + right * step, y + bottom * step);
        await page.mouse.up();
    }
    await button(page, 'Rectangle').click();
    await stroke([12, 18], [40, 46]);
    await stroke([16, 26], [26, 38]);
    await button(page, 'Fill').click();
    await page.mouse.click(x + 14 * step, y + 20 * step);
    await button(page, 'Line').click();
    await button(page, 'Colour #cc4144').click();
    await stroke([35, 18], [35, 46]);
    await button(page, 'Colour #5d83da').click();
    await stroke([41, 32], [52, 32]);
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Cancel preview')).toHaveCount(0);
}

async function view(page: Page, angle: string, name: string) {
    await button(page, 'Camera').click();
    await page.getByLabel('Choose angle').selectOption(angle);
    await button(page, 'Done').click();
    await expect(page.getByLabel('Camera view', { exact: true })).toHaveText(angle);
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    return canvas.screenshot({ path: test.info().outputPath(name + '.png'), scale: 'css' });
}

// Find the orange bow on the middle scanline. Front looks toward +Z, so the shaft points left.
async function inspectKey(frame: Buffer) {
    const { data, info } = await sharp(frame).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const row = Math.floor(info.height / 2) * info.width;
    const bow: number[] = [];
    for (let x = 0; x < info.width; x++) {
        const i = (row + x) * 3;
        if (data[i] > data[i + 2] + 45) {
            bow.push(x);
        }
    }
    const step = (bow.at(-1)! - bow[0] + 1) / 29;
    expect(step).toBeGreaterThan(2);
    function sample(column: number) {
        const i = (row + Math.floor(bow[0] + (40.5 - column) * step)) * 3;
        return { red: data[i], green: data[i + 1], blue: data[i + 2] };
    }
    const shaft = sample(47), stripe = sample(35), hole = sample(21);
    expect(shaft.blue - shaft.green).toBeGreaterThan(30);
    expect(hole.blue).toBeGreaterThan(hole.red);
    expect(stripe.red - stripe.green).toBeGreaterThan(50);
    expect(stripe.green).toBeLessThan(sample(33).green - 12);
    return data;
}

for (const quality of ['High', 'Low']) {
    test('keep a striped key editable offline at ' + quality, async ({ page, context, hasTouch }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/');
        await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
        await context.setOffline(true);
        await button(page, 'Settings').click();
        await page.getByLabel('Graphics quality').selectOption(quality);
        await button(page, 'Close').click();
        await button(page, 'Start drawing').click();
        await drawKey(page);
        await picture(page, 'original');
        const front = await view(page, 'Front', 'blocky-front');
        const turned = await view(page, 'Front top left', 'blocky-turned');
        await button(page, 'Shape').click();
        await picture(page, 'shape');
        const surface = page.getByRole('group', { name: 'Surface', exact: true });
        const smooth = surface.getByRole('button', { name: 'Smooth' });
        const blocky = surface.getByRole('button', { name: 'Blocky' });
        await expect(blocky).toHaveAttribute('aria-pressed', 'true');
        if (hasTouch) {
            await smooth.tap();
        }
        else {
            await smooth.press('Enter');
        }
        await expect(smooth).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Undo').click();
        await expect(blocky).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Redo').click();
        await expect(smooth).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Hide tools').click();
        const rounded = await view(page, 'Front top left', 'smooth-turned');
        expect(rounded.equals(turned)).toBe(false);
        const flat = await inspectKey(front);
        const soft = await inspectKey(await view(page, 'Front', 'smooth-front'));
        expect(soft.length).toBe(flat.length);
        let changes = 0;
        for (let i = 0; i < soft.length; i += 3) {
            if (Math.abs(soft[i] - flat[i]) > 12 && (soft[i] > soft[i + 2] + 45 || flat[i] > flat[i + 2] + 45)) {
                changes++;
            }
        }
        expect(changes).toBeGreaterThan(50);
        await expect(button(page, 'Saved')).toBeVisible();
        await page.reload();
        await button(page, 'Shape').click();
        await expect(smooth).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Paint').click();
        await button(page, 'Colour #56e5b4').click();
        const stage = page.getByLabel('Creation workshop', { exact: true });
        if (hasTouch) {
            await stage.tap();
        }
        else {
            await stage.click();
        }
        await picture(page, 'painted');
        await button(page, 'Place in world').click();
        await button(page, 'Place').click();
        await expect(button(page, 'Saved')).toBeVisible();
        await page.reload();
        const item = (await worldFile(page)).world.objects[0];
        expect(item).toMatchObject({ surface: 'Smooth' });
        expect(item.sketch.overrides).toEqual({ [32 * 64 + 32]: 8 });
        expect(item.sketch.grid[32 * 64 + 32]).toBe(3);
    });
}
