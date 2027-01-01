import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import { holdWorldSave } from './hold-world-save.ts';
import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

test('Follow brings a drawing to life in Powers and survives undo, redo and placement', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Guide').click();
    await page.getByRole('searchbox').fill('Companion');
    for (const name of ['Start companion', 'Make 3D', 'Powers']) {
        await button(page, name).click();
    }
    const picker = page.getByRole('group', { name: 'Movement', exact: true });
    const follow = picker.getByRole('button', { name: 'Follow', exact: true });
    await expect(follow).toBeInViewport({ ratio: .98, timeout: 2000 });
    await follow.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(follow).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTitle('Dismiss challenge')).toContainText('Choose spot', { timeout: 2000 });
    await expect(picker.getByText(/choose spot.*explore/i)).toBeInViewport();
    await button(page, 'Undo').click();
    await expect(button(page, 'Stay')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Redo').click();
    await expect(follow).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Walk').click();
    await expect(button(page, 'Switch to Walk')).toBeVisible();
    await button(page, 'Cancel switch').click();
    await button(page, 'Choose spot').click();
    await button(page, 'Place here').click();
    await expect(button(page, 'Visit nearby')).toBeVisible();
    await expect(button(page, 'Companion complete')).toBeVisible();
    expect((await worldFile(page)).world.objects).toMatchObject([{ behavior: { kind: 'Follow' } }]);
});

test('Powers explains water and size before a still drawing swims or a car floats', async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Powers']) {
        await button(page, name).click();
    }
    const picker = page.getByRole('group', { name: 'Movement', exact: true });
    for (const [width, height] of [[320, 568], [844, 390], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await picture(page, 'still-powers-' + width);
        for (const movement of await picker.getByRole('button').all()) {
            await expect(movement).toBeInViewport({ ratio: .98 });
            const bounds = await movement.boundingBox();
            expect(bounds?.width).toBeGreaterThanOrEqual(44);
            expect(bounds?.height).toBeGreaterThanOrEqual(44);
        }
        const more = page.getByRole('group', { name: 'More powers' }).getByRole('button');
        await expect(more).toHaveCount(3);
        for (const action of await more.all()) {
            await expect(action).toBeInViewport({ ratio: .98, timeout: 2000 });
            const bounds = await action.boundingBox();
            expect(bounds?.width).toBeGreaterThanOrEqual(44);
            expect(bounds?.height).toBeGreaterThanOrEqual(44);
        }
        await expect.soft(picker.getByText(/Drive.*land.*Swim.*Float.*water.*size/i)).toBeInViewport({
            ratio: .98,
            timeout: 2000
        });
    }
    await button(page, 'Drive').click();
    await button(page, 'Float').click();
    const question = page.getByRole('group', { name: 'Change movement' });
    await picture(page, 'float-switch');
    await expect.soft(question.getByText(/Drive.*Float.*water.*size/i)).toBeInViewport({ ratio: .98, timeout: 2000 });
    await expect(button(page, 'Switch to Float')).toBeInViewport({ ratio: .98 });
    await button(page, 'Switch to Float').click();
    await expect(button(page, 'Float')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Drive')).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Swim').click();
    await expect(question).toContainText(/Solid off/i);
    await expect(question).toContainText(/speed.*2/i);
    for (const [width, height] of [[320, 568], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await expect(question).toBeInViewport({ ratio: .98 });
    }
});

test('Powers names a moving platform and explains what switching removes before I decide', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Play in world', 'More recipes']) {
        await button(page, name).click();
    }
    await page.getByLabel('Motion recipe', { exact: true }).selectOption('Moving platform');
    await page.getByLabel('Travel distance', { exact: true }).press('Home');
    await button(page, 'Keep Moving platform').click();
    await button(page, 'Powers').click();
    const picker = page.getByRole('group', { name: 'Movement', exact: true });
    await expect.soft(picker).toContainText('Now · Move');
    await button(page, 'Swim').click();
    const question = page.getByRole('group', { name: 'Change movement' });
    await expect.soft(question).toContainText(/path.*rider/i);
    await button(page, 'Cancel switch').click();
    await button(page, 'Abilities').click();
    await button(page, 'Move').click();
    await expect(page.getByLabel('Allow a rider')).toBeChecked();
});

for (const stage of ['Create', 'Placement']) {
    test(stage + ' cancels a proposed switch before leaving Powers and restores keyboard focus', async ({ page }) => {
        await page.goto('/#studio');
        for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Powers', 'Drive']) {
            await button(page, name).click();
        }
        if (stage === 'Placement') {
            await button(page, 'Choose spot').click();
            await button(page, 'Powers').click();
        }
        const swim = button(page, 'Swim');
        const question = page.getByRole('group', { name: 'Change movement' });
        const commit = button(page, stage === 'Placement' ? 'Place here' : 'Choose spot');
        for (const exit of ['Back one stage', 'Browser Back', 'Escape', 'Cancel switch']) {
            await expect(commit).toBeVisible();
            await swim.press('Enter');
            await expect(button(page, 'Switch to Swim')).toBeVisible();
            await expect.soft(commit).toBeHidden({ timeout: 1500 });
            await expect(button(page, 'Cancel switch')).toBeFocused({ timeout: 2000 });
            if (exit === 'Browser Back') {
                await page.goBack();
            }
            else if (exit === 'Escape') {
                await page.keyboard.press('Escape');
            }
            else {
                await button(page, exit).click();
            }
            await expect(question).toBeHidden();
            await expect(button(page, 'Drive')).toHaveAttribute('aria-pressed', 'true', { timeout: 2000 });
            await expect(swim).toBeFocused({ timeout: 2000 });
        }
        await button(page, 'Back one stage').click();
        await expect(swim).toBeHidden();
        await button(page, 'Powers').click();
        await expect(button(page, 'Drive')).toHaveAttribute('aria-pressed', 'true');
        await expect(button(page, 'Switch to Swim')).toBeHidden();
    });
}

test('switching a custom swimmer explains what changes before saving or placing a copy', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim']) {
        await button(page, name).click();
    }
    await page.getByLabel('Personality').selectOption('Social');
    await page.getByLabel('Rest between swims').check();
    for (
        const name of [
            'Choose world',
            'Archipelago',
            'Set swim path',
            'Add left',
            'Release fish',
            'Edit fish',
            'Powers',
            'Fly'
        ]
    ) {
        await button(page, name).click();
    }
    const question = page.getByRole('group', { name: 'Change movement' });
    await expect.soft(question).toContainText(/adds wings.*swim path.*Social swim.*rest.*Undo/i, { timeout: 2000 });
    for (const name of ['Save as new', 'Apply changes', 'Edit swimming']) {
        await expect.soft(button(page, name)).toBeHidden({ timeout: 1500 });
    }
    for (const [width, height] of [[1366, 768], [820, 1180], [390, 844], [844, 390], [320, 568], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await picture(page, 'switch-to-flight-' + width);
        await expect.soft(question).toBeInViewport({ ratio: .98, timeout: 2000 });
    }
    await button(page, 'Cancel switch').click();
    await expect(button(page, 'Edit swimming')).toBeVisible();
    await expect(button(page, 'Apply changes')).toContainText(/this one/i);
    await expect(button(page, 'Swim')).toHaveAttribute('aria-pressed', 'true');
    await page.setViewportSize({ width: 900, height: 500 });
    await openEditorSettings(page);
    for (const name of ['Workspace layout', 'Advanced', 'Apply layout', 'Close']) {
        await button(page, name).click();
    }
    await expect(page.getByRole('group', { name: 'Pinned tools' })).toBeVisible();
    await button(page, 'Fly').click();
    await expect(button(page, 'Switch to Fly')).toBeVisible();
    for (const name of ['Save as new', 'Apply changes']) {
        await expect.soft(button(page, name)).toBeHidden({ timeout: 1500 });
    }
    await button(page, 'Switch to Fly').click();
    await expect(button(page, 'Fly')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Save as new')).toContainText(/place a copy/i);
    await expect(button(page, 'Apply changes').or(button(page, 'Choose air'))).toContainText(/this one/i);
    await picture(page, 'flight-draft');
    await button(page, 'Undo').click();
    await expect(button(page, 'Swim')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Personality')).toHaveValue('Social');
    await expect(page.getByLabel('Rest between swims')).toBeChecked();
});

async function walkAshore(page: Page) {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim']) {
        await button(page, name).click();
    }
    await page.getByLabel('Personality').selectOption('Social');
    await page.getByRole('region', { name: 'Swim settings' }).getByRole('slider', { name: /Speed/ }).fill('5');
    await page.getByLabel('Rest between swims').check();
    for (const name of ['Choose world', 'Archipelago', 'Set swim path', 'Add left', 'Release fish', 'Edit world']) {
        await button(page, name).click();
    }
    const [fish] = (await worldFile(page)).world.objects;
    for (const name of ['Close', 'Powers', 'Walk']) {
        await button(page, name).click();
    }
    const question = page.getByRole('group', { name: 'Change movement' });
    await picture(page, 'walk-switch');
    await expect(question).toContainText(/Walk.*land.*road.*size/i, { timeout: 2000 });
    for (const name of ['Switch to Walk', 'Choose land', 'Move here']) {
        await button(page, name).click();
    }
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    const [walker] = (await worldFile(page)).world.objects;
    expect(walker.travelDesign?.gait?.kind).toBe('Walk');
    expect(walker.scale).toBe(fish.scale);
    await button(page, 'Close').click();
    return { fish, walker };
}

test('Swim offers the last water home, keeps legs and saves only on Move here', async ({ page, context }) => {
    const { fish, walker } = await walkAshore(page);
    await button(page, 'Powers').click();
    await button(page, 'Swim').click();
    await picture(page, 'return-choice');
    const home = button(page, 'Preview previous home');
    await expect(home).toBeInViewport({ ratio: .98, timeout: 2000 });
    const question = page.getByRole('group', { name: 'Change movement' });
    await expect(question).toContainText(/keeps legs.*Social.*previous speed.*New swim settings.*Curious.*2 m\/s/i);
    const viewport = page.viewportSize();
    for (const [width, height] of [[320, 568], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await expect(question).toBeInViewport({ ratio: .98, timeout: 2000 });
    }
    if (viewport) {
        await page.setViewportSize(viewport);
    }
    await expect(button(page, 'New swim settings')).toBeInViewport({ ratio: .98 });
    await home.click();
    await expect(button(page, 'Move here')).toBeEnabled();
    await picture(page, 'previous-water');
    expect((await worldFile(page)).world.objects).toEqual([walker]);
    await button(page, 'Close').click();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await expect(button(page, 'Preview')).toBeVisible();
    await page.evaluate(holdWorldSave, false);
    await button(page, 'Move here').click();
    await expect(button(page, 'Saving')).toHaveText('Moving');
    await page.evaluate(holdWorldSave, true);
    const arrival = page.getByRole('complementary', { name: 'Placed creation' });
    await expect(arrival).toBeVisible();
    await expect(button(page, 'Saving')).toHaveText('Saving');
    await expect(button(page, 'Draw another')).toBeDisabled();
    await expect(button(page, 'Swim as it')).toBeEnabled();
    await picture(page, 'saving-workspace');
    await expect.soft(arrival.getByRole('status')).toHaveText(/Saving/, { timeout: 1500 });

    await failDatabaseOpen(page, 'fjordfall-workspaces', 'until-restored');
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(button(page, 'Check draft')).toBeVisible();
    await expect(button(page, 'Draw another')).toBeDisabled();
    await expect.soft(arrival.getByRole('alert')).toContainText(/draft/i, { timeout: 1500 });
    for (const [width, height] of [[844, 390], [320, 568]]) {
        await page.setViewportSize({ width, height });
        await expect(button(page, 'Retry draft save')).toBeInViewport({ ratio: .98 });
        await picture(page, 'failed-workspace-' + width);
        await button(page, 'Swim as it').click({ trial: true, timeout: 2000 });
    }
    await page.evaluate(() => document.dispatchEvent(new Event('restore-storage')));
    await button(page, 'Retry draft save').click();
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    await expect(button(page, 'Draw another')).toBeEnabled();
    await picture(page, 'saved-workspace');
    await page.reload();
    const objects = (await worldFile(page)).world.objects;
    expect(objects).toMatchObject([{
        id: fish.id,
        swim: fish.swim,
        speed: fish.speed,
        x: fish.x,
        z: fish.z,
        travelDesign: walker.travelDesign
    }]);
});

test('after a walk I can cancel the return and deliberately choose new water', async ({ page }) => {
    const { fish, walker } = await walkAshore(page);
    await button(page, 'Steer it').click();
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await page.keyboard.up('w');
    for (const name of ['Edit world', 'Powers', 'Swim', 'Preview previous home', 'Cancel']) {
        await button(page, name).click();
    }
    await button(page, 'Discard edits').click();
    expect((await worldFile(page)).world.objects).toEqual([walker]);
    for (const name of ['Close', 'Powers', 'Swim', 'New swim settings', 'Choose water', 'Move here']) {
        await button(page, name).click();
    }
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ id: fish.id, speed: 2, swim: { mode: 'Free swim', route: [] } }]);
    expect([world.objects[0].x, world.objects[0].z]).not.toEqual([fish.x, fish.z]);
});
