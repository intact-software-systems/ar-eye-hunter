import { expect, test } from '@playwright/test';

import { button, picture, place } from './studio-controls.ts';
import { textContrast } from './text-contrast.ts';

test.use({ viewport: { width: 390, height: 844 } });

test('Drive is legible before hover in either action menu', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await place(page);
    for (const name of ['Drive', 'Keep ability', 'Enter world', 'Actions for Creation 1']) {
        await button(page, name).click();
    }
    const drive = page.getByRole('dialog').getByRole('button', { name: 'Drive Creation 1' });
    for (const layout of ['wheel', 'list']) {
        if (layout === 'list') {
            await button(page, 'Show list').click();
        }
        await picture(page, layout);
        expect.soft(await drive.evaluate(textContrast), layout).toBeGreaterThanOrEqual(4.5);
    }
    await drive.focus();
    expect(await drive.evaluate(textContrast)).toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press('Enter');
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
});

test('Sandbox reveals the race and the first shell stays clear in landscape', async ({ page }) => {
    await page.goto('/#studio');
    page.once('dialog', (dialog) => dialog.accept());
    for (const name of ['Try the trout', 'Build', 'Games', 'Sandbox']) {
        await button(page, name).click();
    }
    const race = button(page, 'Make shell race');
    await picture(page, 'sandbox');
    await expect.soft(race).toBeInViewport({ ratio: 1, timeout: 1500 });
    await race.click();
    await button(page, 'Test game').click();
    await page.setViewportSize({ width: 568, height: 320 });
    const quest = page.getByText(/Quest 0 \/ 5 · Reach Shell Harbour/);
    await expect(quest).toBeInViewport({ ratio: 1 });
    await picture(page, 'race');
    const instruction = page.getByText(/Reach all five singing shells/);
    await expect.soft(instruction).toBeHidden({ timeout: 1000 });
    expect.soft(await quest.evaluate((label) => label.getBoundingClientRect().bottom)).toBeLessThan(80);
    await quest.click();
    await expect(instruction).toBeInViewport({ ratio: 1 });
    await expect(page.getByText('Leaderboard')).toBeInViewport({ ratio: 1 });
});

test('bridge controls name the cargo and the pickup message leaves the aircraft visible', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Choose world', 'Adventures', 'The Broken Bridge', 'Use starter', 'Start adventure']) {
        await button(page, name).click();
    }
    const grip = button(page, 'Grip Parcel');
    await expect(grip).toBeInViewport({ ratio: 1 });
    await picture(page, 'grip');
    expect.soft(await grip.innerText()).toMatch(/Grip\s+Parcel/);
    await page.setViewportSize({ width: 844, height: 390 });
    await grip.click();
    const notice = page.getByText('Gripped Parcel');
    await expect(notice).toBeVisible();
    expect.soft(await notice.evaluate((node) => node.getBoundingClientRect().bottom / innerHeight)).toBeLessThan(0.4);
    await picture(page, 'cargo');
    const deliver = button(page, 'Deliver Parcel');
    await expect(deliver).toBeInViewport({ ratio: 1 });
    expect(await deliver.innerText()).toMatch(/Deliver\s+Parcel/);
});
