import { expect, test } from '@playwright/test';

import { button, picture, place } from './studio-controls.ts';

test('preview performers before connecting or sending anything', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    await page.context().setOffline(true);
    for (const action of ['Worlds', 'Together', 'Host']) {
        await button(page, action).click();
    }
    const scope = page.getByRole('group', { name: 'Sharing Fjordfall' });
    await expect(scope).toContainText('1 placed creation', { timeout: 1400 });
    await expect(scope.getByRole('img', { name: 'Creation 1' })).toBeVisible();
    const invitation = page.getByLabel('Invitation preset');
    await invitation.selectOption('Build together');
    await button(page, 'Back').click();
    await button(page, 'Put on a show').click();
    const trout = page.getByRole('dialog').getByRole('button', { name: /Creation 1/ });
    await expect(trout).toHaveCount(1, { timeout: 1500 });
    await expect(trout).toHaveAccessibleName(/^Fjordfall.*My creations.*Creation 1/);
    await trout.click();
    await picture(page, 'performers');
    await button(page, 'Preview stage').click();
    await expect(page.getByText('Star', { exact: true })).toBeVisible();
    await expect.soft(invitation).toHaveValue('View only', { timeout: 1500 });
    await picture(page, 'stage');
    await button(page, 'Back').click();
    await expect(trout).toHaveAttribute('aria-pressed', 'true', { timeout: 3000 });
    await button(page, 'Show separate copies').click();
    const saved = page.getByRole('button', { name: /^My creations.*Creation 1/ });
    await saved.click();
    await button(page, 'Preview stage').click();
    await expect(page.getByText('Moon', { exact: true })).toBeVisible();
    await button(page, 'Back').click();
    await expect(saved).toHaveAttribute('aria-pressed', 'true', { timeout: 1400 });
    await button(page, 'Preview stage').click();
    await invitation.selectOption('Play together');
    await button(page, 'Back').click();
    await button(page, 'Back').click();
    await button(page, 'Host').click();
    await expect(invitation).toHaveValue('View only');
    await button(page, 'Back').click();
    await button(page, 'Put on a show').click();
    await expect(trout).toHaveAttribute('aria-pressed', 'false');
    await expect(button(page, 'Preview stage')).toBeDisabled();
    await trout.click();
    await button(page, 'Preview stage').click();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Saved')).toBeVisible();
});

test('preview a private first flight offline and back out without changing the next invitation', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    await page.context().setOffline(true);
    for (const action of ['Worlds', 'Together', 'Tell a story']) {
        await button(page, action).click();
    }
    const drawing = page.getByRole('dialog').getByRole('button', { name: /Creation 1/ });
    await drawing.click();
    await expect(page.getByLabel('Story setting')).toBeInViewport({ ratio: .98 });
    expect((await page.getByLabel('Story setting').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(button(page, 'Preview story')).toBeInViewport({ ratio: .98 });
    await picture(page, 'story-selection');
    await button(page, 'Preview story').click();
    await expect(page.getByText(/The Sleeping Mountain.*Fly Star/)).toBeVisible();
    await expect(page.getByLabel('Invitation preset')).toHaveValue('Play together');
    expect((await page.getByLabel('Invitation preset').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(button(page, 'Host story')).toBeInViewport({ ratio: .98 });
    await expect(page.locator('.performers.preview svg').first()).toBeInViewport({ ratio: .98 });
    await picture(page, 'story-preview');
    await button(page, 'Back').click();
    await expect(drawing).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Back').click();
    await button(page, 'Host').click();
    await expect(page.getByLabel('Invitation preset')).toHaveValue('View only');
});
