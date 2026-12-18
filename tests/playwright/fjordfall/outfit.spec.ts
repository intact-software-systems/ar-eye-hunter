import { expect, test } from '@playwright/test';
import { draftBootAndGoHome, selectBootDraft } from './explorer-controls.ts';
import { button, picture } from './studio-controls.ts';

test('fit a drawn tail and jacket and undo a whole outfit', async ({ page }) => {
    await page.goto('/');
    await draftBootAndGoHome(page);
    await button(page, 'My explorer').click();
    await button(page, 'Wear').click();
    await selectBootDraft(page);
    const where = page.getByLabel('Wear as');
    for (const slot of ['Jacket', 'Hair', 'Horns', 'Tail']) {
        await where.selectOption(slot, { timeout: 3000 });
        await button(page, 'Try on').click();
    }
    await page.getByLabel('Drawing fit').selectOption('Small');
    await button(page, 'Turn right').click();
    await picture(page, 'tail');
    await button(page, 'Keep explorer').click();
    await expect(button(page, 'Undo outfit')).toBeEnabled();
    await button(page, 'Undo outfit').click();
    await expect(button(page, 'Remove')).toBeDisabled();
    await where.selectOption('Jacket');
    await expect(button(page, 'Remove')).toBeDisabled();
});

test('borrow the boot as wings and fly back to my launch point', async ({ page }) => {
    await page.goto('/');
    await draftBootAndGoHome(page);
    for (const label of ['Choose world', 'Grasslands', 'Play menu', 'Become a drawing']) {
        await button(page, label).click();
    }
    await selectBootDraft(page);
    await button(page, 'Borrow a feature').click({ timeout: 3000 });
    await page.getByLabel('Borrow as').selectOption('Wings');
    await button(page, 'Keep feature').click();
    await expect(page.getByText('Explorer saved on this device.')).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Play menu').click();
    await button(page, 'Fly with wings').click();
    const height = page.getByLabel('Flight height');
    const before = await height.innerText();
    await page.keyboard.down('r');
    await expect(height).not.toHaveText(before);
    await page.keyboard.up('r');
    await picture(page, 'wings');
    await button(page, 'Land at start').click();
    await expect(button(page, 'Camera')).toBeVisible();
    await expect(button(page, 'Free flight')).toBeVisible();
});

test('design a greeting, rename an offline look and remove only the saved copy', async ({ page }) => {
    await page.goto('/');
    for (const name of ['My explorer', 'Fox', 'Wardrobe']) {
        await button(page, name).click({ timeout: 3000 });
    }
    await page.getByLabel('My greeting').selectOption('Celebrate');
    await page.getByLabel('Friend answers').selectOption('Peek');
    const name = page.getByLabel('Look name');
    await name.fill('Star fox');
    await button(page, 'Save look').click();
    await name.fill('Quiet star');
    await button(page, 'Rename').click();
    await expect(button(page, 'Quiet star')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    for (const step of ['My explorer', 'Wardrobe', 'Quiet star']) {
        await button(page, step).click();
    }
    await expect(page.getByLabel('My greeting')).toHaveValue('Celebrate');
    await expect(page.getByLabel('Friend answers')).toHaveValue('Peek');
    await picture(page, 'wardrobe');
    await button(page, 'Delete look').click();
    await expect(button(page, 'Quiet star')).toHaveCount(0);
    for (const step of ['Keep explorer', 'Done', 'Choose world', 'Grasslands', 'Play menu', 'My greeting']) {
        await button(page, step).click();
    }
    await expect(button(page, 'Camera')).toBeVisible();
});

test('a failed wardrobe read cannot replace a collection or trap the player', async ({ page }) => {
    await page.goto('/');
    await button(page, 'My explorer').click();
    await page.evaluate(() => {
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (name, version) {
            if (name.includes('wardrobe')) {
                throw new Error('Storage unavailable');
            }
            return open.call(this, name, version);
        };
    });
    await button(page, 'Wardrobe').click();
    await expect(page.getByText('Could not open your wardrobe.')).toBeVisible();
    await page.getByLabel('Look name').fill('No overwrite');
    await expect(button(page, 'Save look')).toBeDisabled();
    await button(page, 'Back to looks').click();
    await button(page, 'Done').click();
    await expect(button(page, 'My explorer')).toBeVisible();
});
