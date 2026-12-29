import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';

import { button } from './studio-controls.ts';

async function expectOnlyPanel(page: Page, name: string) {
    await expect(page.getByRole('dialog', { name, exact: true })).toBeVisible();
    await expect(page.locator('dialog:modal')).toHaveCount(1);
}

async function expectFocusUncovered(control: Locator) {
    await expect(control).toBeFocused();
    await expect.poll(() =>
        control.evaluate((node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        })
    ).toBe(true);
}

test('Escape exits Adventures one panel at a time even on the first visit', async ({ page, browserName }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Adventures').click();
    await expect(page.getByRole('dialog', { name: 'Adventures' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expectOnlyPanel(page, 'Choose world');
    await expect(button(page, 'Adventures')).toBeFocused();
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
    await expect(button(page, 'Worlds')).toBeFocused();
});

test('Back finds the mission again and Cancel returns to world choices', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Adventures').press('Enter');
    await expectOnlyPanel(page, 'Adventures');
    await expect(button(page, 'Worlds')).toBeHidden();
    await button(page, 'Rescue').click();
    await button(page, 'Back').click();
    await expect(button(page, 'Rescue')).toBeFocused();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Adventures')).toBeFocused();
    await page.keyboard.press('Enter');
    await expectOnlyPanel(page, 'Adventures');
    await page.keyboard.press('Escape');
    await expect(button(page, 'Adventures')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(button(page, 'Choose world')).toBeFocused();
});

for (const launcher of ['Settings', 'Worlds', 'Choose world']) {
    test(launcher + ' keeps its place across a child panel', async ({ page, hasTouch }) => {
        const design = launcher === 'Choose world';
        const parent = launcher === 'Worlds' ? 'Settings' : launcher;
        const child = design ? 'My templates' : 'Workspace layout';
        async function activate(name: string) {
            const control = button(page, name);
            if (hasTouch) {
                await control.tap();
            }
            else {
                await control.click();
            }
        }

        await page.goto('/');
        if (launcher === 'Worlds') {
            await activate('Start drawing');
        }
        await activate(launcher);
        if (launcher === 'Worlds') {
            await expectOnlyPanel(page, 'Local worlds');
            await expect(page.getByLabel('Graphics quality')).toBeHidden();
            await expect(button(page, child)).toBeHidden();
            await activate('Settings');
            await expect(button(page, 'Export')).toBeHidden();
        }
        if (design) {
            await activate('Design your world');
            await button(page, 'Details').click();
            await page.getByLabel('World seed').fill('84');
        }
        const panel = page.getByRole('dialog', { name: parent });
        await button(page, child).scrollIntoViewIfNeeded();
        const position = await panel.evaluate((node) => node.scrollTop);
        await activate(child);
        await expectOnlyPanel(page, child);
        if (!design) {
            await activate('Advanced');
        }
        await activate(design ? 'Close' : 'Cancel layout');
        await expectOnlyPanel(page, parent);
        await expect(button(page, child)).toBeFocused();
        expect(await panel.evaluate((node) => node.scrollTop)).toBe(position);
        await activate(child);
        if (!design) {
            await expect(button(page, 'Simple')).toHaveAttribute('aria-pressed', 'true');
        }
        await page.keyboard.press('Escape');
        await expect(button(page, child)).toBeFocused();
        if (design) {
            await expect(page.getByLabel('World seed')).toHaveValue('84');
        }
        await page.keyboard.press('Escape');
        if (design) {
            await expect(button(page, 'Design your world')).toBeFocused();
            await page.keyboard.press('Escape');
        }
        if (launcher === 'Worlds') {
            await expectOnlyPanel(page, 'Local worlds');
            await expect(button(page, 'Settings')).toBeFocused();
            await page.keyboard.press('Escape');
        }
        await expect(button(page, launcher)).toBeFocused();
    });
}

test('Worlds keeps keyboard focus clear of its heading on a short screen', async ({ page, browserName }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').press('Enter');
    const library = page.getByText('My library', { exact: true });
    await library.press('Enter');
    await expect(page.getByLabel('Save in folder')).toBeVisible();
    await expectFocusUncovered(library);
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab');
    await expectFocusUncovered(button(page, 'Together'));
    await page.keyboard.press('Escape');
    await expect(button(page, 'Worlds')).toBeFocused();
});

test('Back returns to each ride choice within Rescue', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Adventures').click();
    await button(page, 'Rescue').click();
    for (const choice of ['Use starter', 'My creations', 'Draw something new']) {
        await button(page, choice).click();
        if (choice === 'Draw something new') {
            await page.getByLabel('New drawing blocks').click();
            await button(page, 'Use drawing').click();
            await button(page, 'Back').click();
            await expect(button(page, 'Use drawing')).toBeFocused();
        }
        await button(page, 'Back').click();
        await expect(button(page, choice)).toBeFocused();
    }
});

test('My library restores both launchers after browsing presets', async ({ page }) => {
    await page.goto('/');
    await button(page, 'My library').click();
    for (const shelf of ['My recipes', 'My patterns']) {
        await button(page, shelf).click();
        await expectOnlyPanel(page, shelf);
        await page.keyboard.press('Escape');
        await expectOnlyPanel(page, 'My library');
        await expect(button(page, shelf)).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await expect(button(page, 'My library')).toBeFocused();
});

test('My templates keeps Close reachable while scrolling through saved designs', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 568 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Design your world').click();
    await button(page, 'My templates').click();
    for (let index = 1; index <= 8; index++) {
        await page.getByLabel('Template name').fill('Harbour ' + index);
        await button(page, 'Save template').click();
        await expect(button(page, 'Use Harbour ' + index)).toBeVisible();
    }
    const last = page.getByRole('button', { name: /^Delete Harbour/ }).last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(page.getByLabel('Template name')).not.toBeInViewport();
    await expect(button(page, 'Close')).toBeInViewport({ ratio: 1 });
    await button(page, 'Close').click();
    await expect(button(page, 'My templates')).toBeFocused();
});

test('Apply layout restores the launcher once the layout is saved', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    await button(page, 'Workspace layout').click();
    await button(page, 'Advanced').click();
    await button(page, 'Apply layout').click();
    await expect(button(page, 'Workspace layout')).toBeEnabled();
    await expect(button(page, 'Workspace layout')).toBeFocused();
});
