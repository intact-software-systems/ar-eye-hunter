import { expect, test } from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import { holdWorldSave } from './hold-world-save.ts';
import { hasDrawingAndWater } from './rendering-checks.ts';
import { button, drawBoot, drawSquare, picture, place, worldFile } from './studio-controls.ts';

test('attach a saved trout to a boot and play with the invention as one creation', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true }).click();
    await button(page, 'More tools').click();
    if (await button(page, 'Clear').isVisible()) {
        await button(page, 'Clear').click();
    }
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Parts').click();
    await button(page, 'Combine').click();
    await button(page, 'Half').click();
    await expect(page.getByLabel('Invention preview')).toBeVisible();
    await picture(page, 'invention');
    await button(page, 'Attach part').click();
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    const selectedPart = page.getByLabel('Edit part').locator('option:checked');
    await expect(selectedPart).toHaveText('Creation 1');
    await button(page, 'Combine').click();
    await page.getByLabel('Copy from').selectOption({ label: 'Creation 1 · My creations' });
    await expect(button(page, 'Fixed')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Test pivot')).toBeDisabled();
    await button(page, 'Quarter').click();
    await button(page, 'Bottom').click();
    const combine = page.getByRole('dialog', { name: 'Combine drawings' });
    await combine.getByRole('button', { name: 'Hinge', exact: true }).click();
    await button(page, 'Test pivot').click();
    await picture(page, 'saved-hinge');
    await button(page, 'Turn view').click();
    await button(page, 'Attach part').click();
    await expect(selectedPart).toHaveText('Creation 1 (2)');
    await button(page, 'Undo').click();
    await expect(selectedPart).toHaveText('Creation 1');
    await button(page, 'Redo').click();
    await expect(selectedPart).toHaveText('Creation 1 (2)');
    await button(page, 'Test as is').click();
    await expect(button(page, 'Restart')).toBeVisible();
    await button(page, 'Back').click();
    await button(page, 'Place in world').click();
    await button(page, 'Road').click();
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    await button(page, 'Parts').click();
    await page.getByLabel('Edit part').selectOption({ index: 1 });
    await expect(page.getByLabel('Part name')).toHaveValue('Creation 1');
    await button(page, 'Spin').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const before = (await worldFile(page)).world.objects[1];
    await button(page, 'Close').click();
    await button(page, 'Reposition').click();
    await expect(page.getByText(/moving parts may hit Creation 1/i)).toBeVisible();
    await button(page, 'Rotate').click();
    await button(page, 'Land').click();
    await expect(page.getByText(/box shows room for moving parts/i)).toBeVisible();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(2);
    expect(world.objects[0].parts).toBeUndefined();
    expect(world.objects[1].parts).toHaveLength(2);
    expect(world.objects[1].parts).toEqual(before.parts);
    expect(world.objects[1].parts?.[1]).toMatchObject({
        name: 'Creation 1 (2)',
        ability: 'Interact',
        clip: { name: 'Hinge', loop: false }
    });
    expect(world.objects[1].parts?.[1].blocks.length).toBeLessThan(world.objects[1].parts![0].blocks.length);
    expect(world.objects[1].parts?.[0]).toMatchObject({ name: 'Creation 1', clip: { name: 'Spin' } });
});

test('Combine starts with the other saved drawing even when both are named Creation 1', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Saved', 'Save draft']) {
        await button(page, name).click();
    }
    await expect(page.getByRole('heading', { name: 'Favorites' })).toBeVisible();
    for (const name of ['Close', 'Home screen', 'Draw new', 'Draw mine']) {
        await button(page, name).click();
    }
    await drawBoot(page);
    for (const name of ['Make 3D', 'Saved', 'Keep as version']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Edit a copy')).toHaveCount(2);
    await button(page, 'Close').click();
    const source = page.getByLabel('Copy from');
    const trout = 'Creation 1 · Favorites';
    const boot = 'Creation 1 · My creations';
    await button(page, 'Parts').click();
    await button(page, 'Combine').click();
    await expect(source.getByRole('option', { name: trout, exact: true })).toHaveCount(1);
    await expect(source.getByRole('option', { name: boot, exact: true })).toHaveCount(1);
    await expect(source.locator('option:checked')).toHaveText(trout);
    await page.setViewportSize({ width: 320, height: 568 });
    await expect(button(page, 'Attach part')).toBeInViewport({ ratio: 1 });
    await picture(page, 'boot-with-trout');
    await source.selectOption({ label: boot });
    await expect(source.locator('option:checked')).toHaveText(boot);
    for (const name of ['Cancel', 'Home screen', 'Draw new', 'Resume drawing', 'Resume 2', 'Parts', 'Combine']) {
        await button(page, name).click();
    }
    await expect(source.locator('option:checked')).toHaveText(boot);
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(button(page, 'Attach part')).toBeInViewport({ ratio: 1 });
    await picture(page, 'trout-with-boot');
    await button(page, 'Attach part').click();
    await expect(page.getByLabel('Edit part').getByRole('option')).toHaveCount(2);
});

const drawingHint = /your own drawing.*My library.*world/i;

test('Combine waits for a successful search before explaining how to add a drawing', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Parts']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(holdWorldSave, false);
    await button(page, 'Combine').click();
    await expect(page.getByText('Finding your drawings…')).toBeVisible();
    await expect(page.getByText(drawingHint)).toHaveCount(0);
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(page.getByText(drawingHint)).toBeVisible({ timeout: 2000 });
    await button(page, 'Cancel').click();
    await failDatabaseOpen(page, 'fjordfall-library', 'once');
    await button(page, 'Combine').click();
    await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
    await expect(page.getByText(drawingHint)).toHaveCount(0);
    await expect(button(page, 'Wing')).toBeEnabled();
});

test('cancel both kit and saved drawing previews without attaching a part', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Parts', 'Combine']) {
        await button(page, name).click();
    }
    const source = page.getByLabel('Copy from');
    await expect(page.getByLabel('Invention preview')).toHaveCount(0, { timeout: 1600 });
    const choices = page.getByRole('group', { name: 'Choose a part' });
    await expect(choices.getByRole('button')).toHaveCount(8);
    const hint = page.getByText(drawingHint);
    for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(size);
        await picture(page, 'choose-part-' + size.width);
        await expect.soft(hint).toBeInViewport({ ratio: 1, timeout: 1500 });
        await expect.soft(choices).toBeInViewport({ ratio: .98, timeout: 1500 });
        for (const part of await choices.getByRole('button').all()) {
            await part.click({ trial: true, timeout: 1800 });
        }
        await expect(source).toBeInViewport({ ratio: 1 });
        await expect(button(page, 'Cancel')).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize({ width: 320, height: 568 });
    await choices.getByRole('button', { name: 'Lamp' }).click();
    await expect(hint).toHaveCount(0);
    const preview = page.getByLabel('Invention preview');
    const lamp = await preview.screenshot();
    await source.selectOption({ label: 'Sail · Kit' });
    await expect.poll(async () => lamp.equals(await preview.screenshot())).toBe(false);
    await button(page, 'Cancel').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
    await button(page, 'More tools').click();
    if (await button(page, 'Clear').isVisible()) {
        await button(page, 'Clear').click();
    }
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Parts', 'Combine', 'Full', 'Left']) {
        await button(page, name).click();
    }
    const dialog = page.getByRole('dialog');
    await expect(source.locator('option:checked')).toHaveText('Creation 1 · Fjordfall');
    await expect(hint).toHaveCount(0);
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.getByRole('button', { name: 'Top', exact: true }).click();
    await expect(button(page, 'Attach part')).toBeEnabled();
    await button(page, 'Cancel').click();
    await button(page, 'Parts').click();
    await expect(page.getByLabel('Edit part').getByRole('option')).toHaveCount(1);
});

test('use a kit door on a first drawing and keep its hinge after reloading', async ({ page }) => {
    await drawSquare(page);
    for (const name of ['Make 3D', 'Parts', 'Combine']) {
        await button(page, name).click();
    }
    const source = page.getByLabel('Copy from');
    const preview = page.getByLabel('Invention preview');
    const attach = button(page, 'Attach part');
    const dialog = page.getByRole('dialog');
    const hint = dialog.getByRole('status');
    for (const piece of ['Lamp', 'Sail', 'Seat', 'Roof', 'Door']) {
        await source.selectOption({ label: piece + ' · Kit' });
        if (piece === 'Roof') {
            await expect(hint).toContainText('Try Full');
            await button(page, 'Full').click();
            await expect.soft(hint).toContainText('Move the roof', { timeout: 1000 });
        }
        await expect(attach).toBeEnabled();
        await picture(page, 'kit-' + piece);
    }
    await expect.soft(hint).toContainText('Interact swings the door without cutting a hole.', { timeout: 1000 });
    for (const name of ['Front', 'Half', 'Hinge']) {
        await expect(dialog.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(button(page, 'Centre')).toBeDisabled();
    const closed = await preview.screenshot();
    await button(page, 'Test pivot').click();
    await expect.poll(async () => closed.equals(await preview.screenshot())).toBe(false);
    const viewport = page.viewportSize()!;
    for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }, viewport]) {
        await page.setViewportSize(size);
        await picture(page, 'door-swing-' + size.width);
        await expect(preview).toBeInViewport({ ratio: .99 });
        await expect(attach).toBeInViewport({ ratio: .99 });
    }
    await attach.click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    const [building] = world.objects;
    expect(building.parts).toMatchObject([
        { name: 'Door', axis: 'y', locked: false, ability: 'Interact', clip: { name: 'Hinge', loop: false } }
    ]);
    const door = building.parts![0];
    expect(door.blocks).toContain(door.pivot);
    const columns = door.blocks.map((block) => block % 64);
    expect([Math.min(...columns), Math.max(...columns)]).toContain(door.pivot % 64);
    expect(Math.abs(door.clip!.keys.at(-1)!.rotation[1])).toBe(90);
});

test('redo after a trial restores the selected wing and its clip controls', async ({ page }) => {
    await page.goto('/');
    for (const label of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Parts', 'Combine']) {
        await button(page, label).click();
    }
    await page.getByLabel('Copy from').selectOption({ label: 'Wing · Kit' });
    for (const label of ['Front', 'Test pivot', 'Attach part']) {
        await button(page, label).click();
    }
    const selection = page.getByLabel('Edit part');
    await expect(selection.locator('option:checked')).toHaveText('Wing');
    const wing = await selection.inputValue();
    const blocks = page.getByText(/\d+ blocks selected/);
    await expect(blocks).toHaveText(/[1-9]\d* blocks selected/);
    const count = await blocks.innerText();
    for (const label of ['Test as is', 'Interact with Creation 1', 'Back']) {
        await button(page, label).click();
    }
    await expect(selection).toHaveValue(wing);
    await button(page, 'Undo').click();
    await expect(selection).toHaveValue('');
    await expect(button(page, 'Preview clip')).toBeHidden();
    await button(page, 'Redo').click();
    await picture(page, 'restored-wing');
    await expect(selection).toHaveValue(wing, { timeout: 2000 });
    await expect(blocks).toHaveText(count);
    await expect(button(page, 'Preview clip')).toBeVisible();
});

test('testing the hinge keeps the whole fish visible and the wing in reach', async ({ page }) => {
    await page.goto('/#studio');
    for (const label of ['Ideas', 'Use starter', 'Make 3D', 'Parts', 'Combine']) {
        await button(page, label).click();
    }
    await page.getByLabel('Copy from').selectOption({ label: 'Wing · Kit' });
    for (const label of ['Front', 'Test pivot', 'Attach part', 'Test as is']) {
        await button(page, label).click();
    }
    const interact = button(page, 'Interact with Creation 1');
    await expect(interact).toBeVisible();
    const wholeFish = async () =>
        page.evaluate(hasDrawingAndWater, {
            bytes: (await page.screenshot()).toString('base64'),
            drawing: 'whole trout' as const,
            minimumWater: 0
        });
    for (const step of ['arrival', 'camera return', 'swing', 'restart']) {
        if (step === 'camera return') {
            await page.keyboard.press('c');
            await expect.poll(wholeFish).toBe(false);
            await picture(page, 'first person');
            await page.keyboard.press('c');
        }
        if (step === 'swing') {
            await interact.click();
        }
        if (step === 'restart') {
            await page.keyboard.press('c');
            await page.keyboard.down('s');
            await expect(interact).toBeHidden();
            await page.keyboard.up('s');
            await button(page, 'Restart').click();
        }
        await picture(page, step);
        await expect.poll(wholeFish).toBe(true);
        await expect(interact).toBeVisible();
    }
    await button(page, 'Back').click();
    await expect(button(page, 'Undo')).toBeEnabled();
});
