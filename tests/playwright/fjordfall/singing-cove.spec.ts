import { expect, test, type Page } from '@playwright/test';

import { button, drawBoot, picture, worldFile } from './studio-controls.ts';

async function enterSandbox(page: Page) {
    await expect(button(page, 'Worlds')).toBeVisible();
    if (!await button(page, 'Build').isVisible()) {
        await button(page, 'More tools').click();
    }
    page.once('dialog', (dialog) => dialog.accept());
    for (const name of ['Build', 'Games', 'Sandbox', 'Enter world']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Quick build')).toBeVisible();
}

async function lookRight(page: Page, pixels: number) {
    await page.mouse.move(210, 165);
    await page.mouse.down();
    await page.mouse.move(210 + pixels, 165, { steps: 8 });
    await page.mouse.up();
}

test('follow the shells to Singing Cove with sound muted and walk back', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Muted');
    await expect(page.getByText('Sound saved on this device.')).toBeVisible();
    await button(page, 'Close').click();
    await page.goto('/#studio');
    await page.reload();
    await enterSandbox(page);
    await picture(page, 'harbour');
    await page.keyboard.down('w');
    await expect(button(page, 'Interact with Singing Cove')).toBeVisible({ timeout: 45000 });
    await page.keyboard.up('w');
    await picture(page, 'cave');
    await page.keyboard.down('w');
    const pearl = button(page, 'Interact with Royal pearl');
    await expect(pearl).toBeVisible({ timeout: 45000 });
    await page.keyboard.up('w');
    await pearl.click();
    await picture(page, 'pearl');
    await page.keyboard.down('s');
    await expect(button(page, 'Interact with Shell Harbour')).toBeVisible({ timeout: 45000 });
    await page.keyboard.up('s');
    await picture(page, 'home');
});

test('find the cloud and open the rain garden twice', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/#studio');
    await enterSandbox(page);
    await page.keyboard.down('w');
    const cove = button(page, 'Interact with Singing Cove');
    await expect(cove).toBeVisible({ timeout: 45000 });
    await expect(cove).toBeHidden();
    await page.keyboard.up('w');
    await page.mouse.move(620, 165);
    await page.mouse.down();
    await page.mouse.move(227, 205, { steps: 8 });
    await page.mouse.up();
    await picture(page, 'tracks');
    await page.keyboard.down('w');
    const start = button(page, 'Start Rain');
    await expect(start).toBeVisible({ timeout: 12000 });
    await page.keyboard.up('w');
    await picture(page, 'garden');
    await start.click({ trial: true, position: { x: 14, y: 20 }, timeout: 3000 });
    for (let i = 0; i < 2; i++) {
        await start.click();
        const stop = button(page, 'Stop Rain');
        await expect(stop).toBeVisible();
        await picture(page, 'bloom-' + i);
        await stop.click();
        await expect(start).toBeVisible();
    }
});

async function approachGate(page: Page, action: string) {
    await expect(button(page, 'Quick build')).toBeVisible();
    await lookRight(page, 204);
    await page.keyboard.down('w');
    await button(page, action).waitFor({ state: 'visible', timeout: 16000 });
    await page.keyboard.up('w');
}

async function connectBoot(page: Page) {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await enterSandbox(page);
    await approachGate(page, 'Make a switch');
    await button(page, 'Make a switch').click();
    const gate = page.getByRole('dialog', { name: 'Tide gate' });
    await gate.getByRole('combobox').selectOption({ label: 'My drawing' });
    await picture(page, 'connect');
    await button(page, 'Connect drawing').click();
    await button(page, 'Resume play').click();
    await expect(button(page, 'Interact with Tide switch')).toBeVisible();
}

test('thread a pulley, lift my gate and release it safely', async ({ page }) => {
    await connectBoot(page);
    await button(page, 'Thread rope').click();
    await expect(page.getByText(/Slack ·/)).toBeVisible();
    await picture(page, 'slack');
    await button(page, 'Pull rope').click();
    await expect(page.getByText(/Taut ·/)).toBeVisible();
    await button(page, 'Raise gate').click();
    await expect(page.getByText(/Upper limit ·/)).toBeVisible();
    await picture(page, 'lift');
    await button(page, 'Lower gate').click();
    await expect(page.getByText(/Lower limit ·/)).toBeVisible();
    await button(page, 'Detach').click();
    await expect(button(page, 'Thread rope')).toBeVisible();
    await expect(button(page, 'Tide gate help')).toBeVisible();
});

test('a boot lifts the tide gate and reset leaves my switch intact', async ({ page }) => {
    test.slow();
    await connectBoot(page);
    await picture(page, 'switch');
    await button(page, 'Interact with Tide switch').click();
    await expect(button(page, 'Keep open')).toBeVisible();
    await picture(page, 'raised');
    await button(page, 'Keep open').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Enter world').click();
    await approachGate(page, 'Reset gate');
    await picture(page, 'remembered');
    await button(page, 'Reset gate').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects.find((item) => item.id === 'tide-switch')?.rules[0].actions[0].kind).toBe('Open');
    expect(world.objects.find((item) => item.id === 'tide-gate')?.height ?? 0).toBe(0);
    expect(world.objects.some((item) => item.name === 'Sunbird')).toBe(true);
});

test('cross from the harbour to Puffin Spires and follow the lights back', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/#studio');
    await enterSandbox(page);
    await lookRight(page, 393);
    await picture(page, 'distant');
    const harbour = button(page, 'Interact with Harbour light');
    const spires = button(page, 'Interact with Puffin Spires');
    await page.keyboard.down('w');
    await expect(harbour).toBeVisible();
    await page.keyboard.up('w');
    await harbour.click();
    await picture(page, 'east');
    await page.keyboard.down('w');
    await expect(spires).toBeVisible({ timeout: 30000 });
    await page.keyboard.up('w');
    await spires.click();
    await picture(page, 'island');
    await page.keyboard.down('s');
    await expect(harbour).toBeVisible({ timeout: 30000 });
    await page.keyboard.up('s');
});
