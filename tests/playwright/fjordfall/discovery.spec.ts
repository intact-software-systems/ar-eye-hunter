import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button } from './studio-controls.ts';

async function sketch(page: Page) {
    await page.goto('/');
    for (const step of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, step).click();
    }
}

test('find Worlds from the guide before scrolling on a short phone', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await sketch(page);
    await button(page, 'Guide').click();
    const search = page.getByLabel('Search help');
    await search.fill('worlds');
    await expect(page.getByText(/Choose Worlds in the top bar/)).toBeInViewport({ timeout: 2000 });
    await search.fill('zzzz');
    await expect(page.getByText(/No matches/)).toBeInViewport();
});

test('rules and the next abilities are discoverable on the first panel', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await sketch(page);
    await button(page, 'Powers').click();
    await button(page, 'Abilities').click();
    const rules = button(page, 'Advanced rules · 0');
    await expect(rules).toBeInViewport({ ratio: 1, timeout: 2000 });
    await expect(button(page, 'Drive')).toBeInViewport({ ratio: 1 });
    await rules.click();
    await button(page, 'Back to abilities').click();
    await button(page, 'Teleport').click();
});

test('pause directly and distinguish world editing from building here', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await sketch(page);
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toContainText('Edit', { timeout: 2500 });
    await expect(button(page, 'Quick build')).toContainText('Build');
    await button(page, 'Play menu').click();
    await button(page, 'Pause').click();
    await expect(page.getByText('Frozen', { exact: true })).toBeVisible();
    await button(page, 'Resume').click();
    await button(page, 'Edit world').click();
    await expect(button(page, 'View')).toBeVisible();
});

for (const [width, height] of [[480, 320], [320, 568]]) {
    test('make a friend and decorate its house at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await sketch(page);
        await button(page, 'Bring to life').click();
        const friend = button(page, 'Make a friend');
        await expect(friend).toBeInViewport({ ratio: 1, timeout: 2000 });
        await friend.click();
        const current = button(page, 'Here · Fjordfall');
        await expect(current).toBeInViewport({ ratio: 1 });
        await current.click();
        await button(page, 'My companion').click();
        await button(page, 'Decorate house').click();
        await expect(button(page, 'Save home')).toBeVisible();
        await button(page, 'Back').click();
        await expect(button(page, 'Tricks')).toBeVisible();
    });
}

test('distinguish the 3D workshop and find other worlds for a friend', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await sketch(page);
    await expect(button(page, 'Camera')).toContainText('3D', { timeout: 2000 });
    await button(page, 'Bring to life').click();
    await button(page, 'Make a friend').click();
    await expect(button(page, 'All worlds')).toHaveCount(0);
    await button(page, 'Change world').click();
    await expect(button(page, 'All worlds')).toBeFocused();
    await expect(button(page, 'All worlds')).toBeInViewport({ ratio: 1 });
});
