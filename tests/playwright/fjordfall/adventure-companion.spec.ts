import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    changePlaySpeed,
    drawBoot,
    picture,
    worldFile
} from './studio-controls.ts';

// These journeys include drawing, two world loads, a quarter-speed crossing and a replay.
test.slow(({ browserName }) => browserName === 'chromium', 'Software WebGL renders the full journey');

async function invite(page: Page, movement: 'Fly' | 'Swim') {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Make a friend').click();
    await page.getByLabel('Companion name').fill('Scout');
    await button(page, movement).click();
    if (movement === 'Swim') {
        await button(page, 'Fjordfall · 0 objects').click();
        await button(page, 'Meet companion').click();
    }
    else {
        await button(page, 'Here · Fjordfall').click();
    }
    await button(page, 'My companion').click();
    await expect(button(page, 'Send home')).toBeEnabled();
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await button(page, 'Choose world').click();
    await button(page, 'Adventures').click();
}

test('my flying boot guides Rescue and returns for replay', async ({ page }) => {
    await invite(page, 'Fly');
    await page.getByRole('dialog', { name: 'Adventures' }).getByRole('button', { name: 'Rescue', exact: true }).click();
    await button(page, 'Use starter').click();
    await button(page, 'Drive').click();
    await expect(page.getByText(/Scout will guide you/)).toBeVisible();
    await picture(page, 'rescue-ready');
    await button(page, 'Start adventure').click();
    await expect(button(page, 'Exit Car')).toBeVisible();
    const guide = page.getByLabel('Companion guide');
    await expect(guide).toContainText(/Scout.*Trout.*Ahead/);
    await expect(guide).toBeInViewport({ ratio: 1 });
    await expect(guide).not.toContainText('We found');
    await picture(page, 'rescue');
    await button(page, 'My companion').click();
    await expect(button(page, 'Visit their world')).toHaveCount(0);
    await button(page, 'Send home').click();
    await expect(page.getByRole('dialog')).toContainText('At home');
    await button(page, 'Close').click();
    await expect(guide).toBeHidden();
    await button(page, 'My companion').click();
    await button(page, 'Come along').click();
    await button(page, 'Close').click();
    await expect(guide).toContainText('Trout');
    await changePlaySpeed(page, '0.25');
    await page.keyboard.down('w');
    await expect(guide).toContainText('Blue gate', { timeout: 14000 });
    await picture(page, 'gate');
    await expect(guide).toContainText('Shelter', { timeout: 14000 });
    await expect(page.getByText('Trout rescued!')).toBeVisible({ timeout: 18000 });
    await page.keyboard.up('w');
    await button(page, 'Replay').click();
    await expect(guide).toContainText('We found the trout here!');
    await picture(page, 'recalled-trout');
    await button(page, 'Edit world').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(5);
    await page.reload();
    await button(page, 'Enter world').click();
    await expect(guide).toContainText('We found the trout here!');
    expect(world.objects.map((item) => item.name)).not.toContain('Scout');
});

test('my swimming boot guides The Lost Lighthouse without becoming a course object', async ({ page }) => {
    await invite(page, 'Swim');
    await button(page, 'The Lost Lighthouse').click();
    await button(page, 'Use starter').click();
    await button(page, 'Boat').click();
    await expect(page.getByText(/Scout will guide you/)).toBeVisible();
    await picture(page, 'lighthouse-ready');
    await button(page, 'Start adventure').click();
    await expect(page.getByText(/Quest 0 \/ 3 · Collect Sunstone/)).toBeVisible();
    const guide = page.getByLabel('Companion guide');
    await expect(guide).toContainText(/Scout.*Sunstone.*Ahead/);
    await expect(guide).toBeInViewport({ ratio: 1 });
    await picture(page, 'channel');
    await changePlaySpeed(page, '0.25');
    await page.keyboard.down('w');
    await expect(guide).toContainText('Sea gate', { timeout: 14000 });
    await picture(page, 'sea-gate');
    await expect(guide).toContainText('Lighthouse', { timeout: 14000 });
    await expect(page.getByText('Lighthouse lit!')).toBeVisible({ timeout: 18000 });
    await page.keyboard.up('w');
    await picture(page, 'lit');
    await button(page, 'Replay').click();
    await expect(guide).toContainText('We found the Sunstone here!');
    await button(page, 'Edit world').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(4);
    expect(world.objects.map((item) => item.name)).not.toContain('Scout');
});
