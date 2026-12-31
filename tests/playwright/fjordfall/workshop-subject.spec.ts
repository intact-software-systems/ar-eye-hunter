import { expect, test } from '@playwright/test';

import { button, place, worldFile } from './studio-controls.ts';

test('the workshop identifies the resident’s world while editing and leaves the subject visible', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }
    const world = page.getByText('Fjordfall', { exact: true }).filter({ visible: true });
    await expect(world).toBeInViewport({ ratio: 0.98 });
    await expect(button(page, 'Change world · Fjordfall')).toBeVisible();

    for (const name of ['Place in world', 'Place', 'Build tools', 'Edit creation']) {
        await button(page, name).click();
    }
    const apply = button(page, 'Apply changes');
    await expect(apply).toBeVisible();
    const subject = page.getByLabel('Object name');
    await expect(subject).toHaveValue('Creation 1');
    await subject.fill('Orange with a purple tail');
    await subject.press('Enter');
    for (
        const [width, height] of [
            [390, 844],
            [844, 390],
            [320, 568],
            [568, 320],
            [820, 1180],
            [701, 900],
            [901, 650],
            [1280, 720],
            [1366, 768]
        ]
    ) {
        await page.setViewportSize({ width, height });
        await expect(subject).toBeInViewport({ ratio: 0.98 });
        await expect(subject).toHaveValue('Orange with a purple tail');
        await expect(world).toBeInViewport({ ratio: 0.98 });
        expect(await world.evaluate((label) => label.scrollWidth <= label.clientWidth)).toBe(true);
        expect(await subject.evaluate((field) => field.clientWidth)).toBeGreaterThanOrEqual(44);
        await expect(apply).toBeInViewport({ ratio: 0.98 });
        await expect(button(page, 'Back one stage')).toBeInViewport({ ratio: 0.98 });
    }

    await page.setViewportSize({ width: 320, height: 568 });
    const worlds = button(page, 'Worlds');
    for (const title of ['Fjordfall harbour east', 'Fjordfall harbour west']) {
        await worlds.click();
        const name = page.getByRole('textbox', { name: 'Name', exact: true });
        await name.fill(title);
        await name.blur();
        await button(page, 'Close').click();
        await expect(worlds).toHaveAccessibleDescription(title, { timeout: 2000 });
        await expect(worlds).toHaveAttribute('title', title);
        await expect(subject).toBeInViewport({ ratio: 0.98 });
    }
});

test('applying a workshop edit changes only the selected copy among identical names', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Make copies').click();
    await button(page, 'Scatter').click();
    await page.getByLabel('Copy preview').click();
    await page.getByRole('button', { name: /Place \d+ copies/ }).click();
    await button(page, 'Done selecting').click();
    await button(page, 'Deselect').click();

    const before = (await worldFile(page)).world.objects;
    await button(page, 'Close').click();
    expect(before.length).toBeGreaterThan(1);
    await button(page, 'Creation 1').nth(1).click();
    await button(page, 'Edit creation').click();
    const name = page.getByLabel('Object name');
    await expect(name).toHaveValue('Creation 1');
    await name.fill('Second trout');
    await name.press('Enter');
    await button(page, 'Apply changes').click();

    const after = (await worldFile(page)).world.objects;
    expect(after).toMatchObject(before.map((item, index) => ({
        id: item.id,
        name: index === 1 ? 'Second trout' : 'Creation 1'
    })));
});

test('same-named worlds keep the current save number in sight for new drawings and resident edits', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Worlds', 'New world', 'Worlds']) {
        await button(page, name).click();
    }
    const saves = page.getByRole('button', { name: /Save \d+ · Fjordfall · 0 objects$/ });
    await expect(saves).toHaveCount(2);
    const current = page.getByRole('button', { name: /^Current world · Save / });
    const number = /Save (\d+) ·/.exec(await current.innerText())![1];
    for (const name of ['Close', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }

    for (const stage of ['new', 'edit']) {
        if (stage === 'edit') {
            for (const name of ['Place in world', 'Place', 'Build tools', 'Edit creation']) {
                await button(page, name).click();
            }
            await expect(button(page, 'Apply changes')).toBeVisible();
        }
        const label = 'Save ' + number + ' · Fjordfall';
        const control = stage === 'new' ? button(page, 'Change world · ' + label) : button(page, 'Worlds');
        await expect(button(page, 'Worlds')).toHaveAccessibleDescription(label);
        for (const [width, height] of [[320, 568], [568, 320], [820, 1180], [1366, 768]]) {
            await page.setViewportSize({ width, height });
            const digits = control.getByText(number, { exact: true });
            await expect(digits).toBeInViewport({ ratio: .98 });
            expect(
                await digits.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)
            ).toBe(true);
        }
    }
});
