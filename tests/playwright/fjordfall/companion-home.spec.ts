import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { addPageStyle } from '../page-headers/add-page-style.ts';
import {
    button,
    drawBoot,
    picture,
    worldFile
} from './studio-controls.ts';

async function build(page: Page) {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (
        const name of [
            'Make 3D',
            'Play in world',
            'Make a friend',
            'Here · Fjordfall',
            'My companion',
            'Decorate house'
        ]
    ) {
        await button(page, name).click();
    }
}

test('build a home for my boot, send it home and remember the roof after reload', async ({ page }) => {
    await build(page);
    await expect(page.getByLabel('Home preview')).toBeVisible();
    await page.getByLabel('Nest picture').selectOption({ index: 1 }, { timeout: 2500 });
    await button(page, 'Round').click();
    await button(page, 'Lagoon').click();
    await button(page, 'Decorate left').click();
    await expect(page.getByLabel('Left side')).toHaveValue('Flowers');
    await button(page, 'Decorate right').press('Enter');
    await expect(page.getByLabel('Right side')).toHaveValue('Flowers');
    await page.getByLabel('Right side').selectOption('Lantern');
    await picture(page, 'build');
    await button(page, 'Save home').click();
    await expect(button(page, 'Decorate house')).toBeEnabled();
    await button(page, 'Send home').click();
    await expect(button(page, 'Come along')).toBeEnabled();
    await button(page, 'Close').click();
    await picture(page, 'rest');
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Decorate house']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Remove picture')).toBeVisible();
    await button(page, 'Remove picture').click();
    await expect(button(page, 'Remove picture')).toHaveCount(0);
    await expect(button(page, 'Round')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Lagoon')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Right side')).toHaveValue('Lantern');
    await button(page, 'Flat').click();
    await button(page, 'Back').click();
    await button(page, 'Decorate house').click();
    await expect(button(page, 'Round')).toHaveAttribute('aria-pressed', 'true');
});

test('decorate both sides, visit another world and come back to the same house', async ({ page }) => {
    await build(page);
    await button(page, 'Honey').click();
    await page.getByLabel('Left side').selectOption('Flowers');
    await page.getByLabel('Right side').selectOption('Lantern');
    await picture(page, 'decorate');
    for (const name of ['Save home', 'Send home', 'Close']) {
        await button(page, name).click();
    }
    await picture(page, 'porch');
    await button(page, 'Edit world').click();
    const home = (await worldFile(page)).world;
    expect(home.objects).toHaveLength(1);
    expect(JSON.stringify(home)).not.toContain('Lantern');
    await button(page, 'New world').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const away = (await worldFile(page)).world;
    for (const name of ['Close', 'Enter world', 'My companion', 'Decorate house']) {
        await button(page, name).click();
    }
    await expect(page.getByLabel('Left side')).toHaveValue('Flowers');
    await page.getByLabel('Left side').selectOption('Tree');
    await page.getByLabel('Right side').selectOption('Cushion');
    for (const name of ['Save home', 'Close', 'Edit world']) {
        await button(page, name).click();
    }
    expect((await worldFile(page)).world).toEqual(away);
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Visit their world']) {
        await button(page, name).click();
    }
    await button(page, 'My companion').click();
    await expect(button(page, 'Visit their world')).toHaveCount(0);
    await button(page, 'Decorate house').click();
    await expect(page.getByLabel('Left side')).toHaveValue('Tree');
    await expect(page.getByLabel('Right side')).toHaveValue('Cushion');
    await expect(button(page, 'Honey')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'return');
    await button(page, 'Remove house').click();
    await expect(button(page, 'Decorate house')).toBeEnabled();
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world).toEqual(home);
});

test('retry a failed home save and keep the house while teaching a trick', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await build(page);
    await button(page, 'Flat').click();
    await page.getByLabel('Right side').selectOption('Tree');
    await page.evaluate(() => {
        const open = indexedDB.open.bind(indexedDB);
        window.addEventListener('restore-storage', () => {
            indexedDB.open = open;
        }, { once: true });
        indexedDB.open = (name, version) => {
            if (name === 'fjordfall-companions') {
                throw new Error('No home storage');
            }
            return open(name, version);
        };
    });
    await button(page, 'Save home').click();
    await expect(page.getByRole('dialog')).toContainText('session only');
    await expect(button(page, 'Retry saving')).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.dispatchEvent(new Event('restore-storage')));
    await button(page, 'Retry saving').click();
    await expect(button(page, 'Retry saving')).toBeHidden();
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Decorate house']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Flat')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Back').click();
    await button(page, 'Tricks').click();
    await page.getByLabel('Trick name').fill('Skip');
    await button(page, 'Hop').click();
    await button(page, 'Teach trick').click();
    await expect(button(page, 'Show Skip')).toBeEnabled();
    await button(page, 'Back').click();
    await button(page, 'Decorate house').click();
    await expect(page.getByLabel('Right side')).toHaveValue('Tree');
    await page.getByLabel('Right side').selectOption('Empty');
    await button(page, 'Save home').click();
    await expect(button(page, 'Decorate house')).toBeEnabled();
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Tricks']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Show Skip')).toBeEnabled();
});

test('enlarged cabin choices and Build controls fit a narrow phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await build(page);
    await expectPorchClearOfSave(page);
    await page.getByLabel('Nest picture').selectOption({ index: 1 });
    await expectPorchClearOfSave(page);
    await addPageStyle(page, 'html { font-size: 125% !important }');
    await button(page, 'Lagoon').click();
    await page.getByLabel('Right side').selectOption('Cushion');
    await page.getByRole('dialog').evaluate((dialog) => {
        dialog.scrollTop = dialog.scrollHeight;
    });
    await expectPorchClearOfSave(page);
    const left = await page.getByLabel('Left side').boundingBox();
    const right = await page.getByLabel('Right side').boundingBox();
    expect(left && right).toBeTruthy();
    expect(left!.y).toBe(right!.y);
    expect(left!.width).toBeCloseTo(right!.width, 0);
    await expectEnlargedControls(page, ['Round', 'Lagoon', 'Save home']);

    for (const step of ['Save home', 'Close', 'Edit world', 'Abilities']) {
        await button(page, step).click();
    }
    await expectEnlargedControls(page, ['Abilities', 'Animate', 'Springboard']);
});

async function expectPorchClearOfSave(page: Page) {
    const save = button(page, 'Save home');
    await expect(save).toBeInViewport({ ratio: 1 });
    const footerTop = await save.evaluate((button) => button.parentElement!.getBoundingClientRect().top);
    for (
        const item of [
            page.getByLabel('Left side'),
            page.getByLabel('Right side'),
            page.getByText(/Send your companion home/)
        ]
    ) {
        await expect(item).toBeInViewport({ ratio: 1 });
        expect(await item.evaluate((element) => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(footerTop);
    }
}

async function expectEnlargedControls(page: Page, names: readonly string[]) {
    for (const name of names) {
        const control = button(page, name);
        await control.scrollIntoViewIfNeeded();
        await expect(control).toBeInViewport();
        const size = await control.evaluate((element) => ({
            font: parseFloat(getComputedStyle(element).fontSize),
            overflow: element.scrollWidth - element.clientWidth
        }));
        expect.soft(size.font, name).toBeGreaterThanOrEqual(17);
        expect.soft(size.overflow, name).toBeLessThanOrEqual(1);
    }
}

test('keep the whole cabin and save action visible while decorating in landscape', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await build(page);
    const preview = page.getByLabel('Home preview');
    await expect(preview).toBeInViewport({ ratio: 0.99 });
    const original = await preview.screenshot();
    await button(page, 'Lagoon').click();
    await expect(preview).toBeInViewport({ ratio: 0.99 });
    const painted = await preview.screenshot();
    expect(painted.equals(original)).toBe(false);
    for (const side of ['Left side', 'Right side']) {
        const select = page.getByLabel(side);
        expect((await select.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        await select.selectOption('Flowers');
        await expect(preview).toBeInViewport({ ratio: 0.99 });
        await expect(button(page, 'Save home')).toBeInViewport({ ratio: 1 });
    }
    expect((await preview.screenshot()).equals(painted)).toBe(false);
});
