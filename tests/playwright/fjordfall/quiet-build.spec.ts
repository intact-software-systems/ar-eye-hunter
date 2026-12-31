import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    place
} from './studio-controls.ts';

test('choose a Build task and keep the selected creation when changing tools', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Deselect').click();
    await picture(page, 'toolbox');
    const tools = page.getByRole('group', { name: 'Build tools' });
    for (const name of ['My creations', 'Nature', 'Bring to life', 'Machines', 'Games', 'Rules']) {
        await expect(tools.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: .98, timeout: 1200 });
    }
    await button(page, 'Nature').click();
    await expect(page.getByLabel('Landscape type')).toBeVisible();
    await button(page, 'Create terrain').click();
    await expect(page.getByRole('heading', { name: 'Weather & light' })).toBeVisible();
    await button(page, 'Done').click();
    await button(page, 'Bring to life').click();
    await expect(page.getByText(/Decorate house/)).toBeVisible();
    await button(page, 'Creation 1').click();
    await expect(button(page, 'Drive')).toBeVisible();
    await button(page, 'Deselect').click();
    await expect(button(page, 'Creation 1')).toBeFocused();
});

test('switch between movement and rules on one machine and expose precision on demand', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Build', 'Landmarks', 'Village', 'Add delivery line', 'Machines', 'Delivery line']) {
        await button(page, name).click();
    }
    await picture(page, 'machine');
    await expect(button(page, 'Rules')).toBeInViewport({ timeout: 1200 });
    await button(page, 'Rules').click();
    await expect(button(page, 'Add rule')).toBeVisible();
    await button(page, 'Animate').click();
    await expect(button(page, 'Test machine')).toBeInViewport();
    await button(page, 'Shape').click();
    await expect(page.getByText('Physics', { exact: true })).toBeHidden();
    await page.getByText('Advanced', { exact: true }).click();
    await page.getByText('Physics', { exact: true }).click();
    await expect(page.getByLabel('Invention cargo')).toBeVisible();
    await page.getByText('Properties', { exact: true }).click();
    await page.getByLabel('Light colour').fill('#3cbcdd');
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Test machine').click();
    await expect(page.getByRole('status', { name: 'Machine trial' })).toContainText(/Start.*Move Parcel/);
    await button(page, 'Edit world').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Play menu')).toBeVisible();
    await expect(button(page, 'Test machine')).toBeHidden();
    await expect(page.getByRole('status', { name: 'Machine trial' })).toBeHidden();
    const parcel = page.getByText('Conveying Parcel', { exact: true });
    await expect(parcel).toBeVisible({ timeout: 4000 });
    const bounds = (await parcel.boundingBox())!;
    const height = page.viewportSize()!.height;
    expect(Math.min(bounds.y + bounds.height, height - bounds.y)).toBeLessThan(height / 4);
    await picture(page, 'play');
});
