import { expect, test, type Page } from '@playwright/test';

import { readTraffic } from './page-traffic.ts';
import { closeEveryPage, joinAs, openScreen, openShow } from './stage-pages.ts';

test.afterEach(({ browser }) => closeEveryPage(browser));

const toShown = (page: Page) => page.locator('[data-cheer]');

/** A cheer lasts a second and is not sent again, so a guest who sees none taps again. */
async function cheerUntilSeen(sender: Page, receiver: Page): Promise<void> {
    await expect(async () => {
        await sender.getByRole('button', { name: 'Send a heart' }).click();
        await expect(toShown(receiver).first()).toBeVisible({ timeout: 1_500 });
    }).toPass();
}

test('cheers go from device to device, and a phone can hide them', async ({ browser }) => {
    const host = await openShow(browser, 'Cheers');
    const screen = await openScreen(browser, host);
    const ada = await joinAs(browser, host, 'Ada');
    const grace = await joinAs(browser, host, 'Grace');

    await cheerUntilSeen(ada, screen);
    await cheerUntilSeen(ada, grace);
    await expect(toShown(screen)).toHaveCount(0);
    for (const page of [ada, grace, screen, host]) {
        for (const direction of ['received', 'sent'] as const) {
            const messages = await readTraffic(page, { direction, carrier: 'ws', text: '"senderId"' });
            expect(messages).not.toEqual([]);
            expect(messages.filter((message) => message.includes('stage.cheer'))).toEqual([]);
        }
    }
    expect(await readTraffic(grace, { direction: 'received', carrier: 'rtc', text: 'stage.cheer' })).not.toEqual([]);

    await grace.getByRole('button', { name: 'Hide cheers' }).click();
    await cheerUntilSeen(ada, screen);
    await expect(toShown(grace)).toHaveCount(0);
    await expect(toShown(ada).first()).toBeVisible();
    await grace.getByRole('button', { name: 'Show cheers' }).click();
    await cheerUntilSeen(ada, grace);
});

test('fast taps send no more than a few cheers, which stand still where motion is unwanted', async ({ browser }) => {
    const host = await openShow(browser, 'Many cheers');
    const screen = await openScreen(browser, host);
    const ada = await joinAs(browser, host, 'Ada');
    await cheerUntilSeen(ada, screen);
    await expect(toShown(screen)).toHaveCount(0);
    const readArrived = async () => (await readTraffic(screen, { direction: 'received', text: 'stage.cheer' })).length;
    const before = await readArrived();
    expect(before).toBeGreaterThan(0);

    await screen.emulateMedia({ reducedMotion: 'reduce' });
    await ada.evaluate(() => {
        for (let tap = 0; tap < 60; tap += 1) {
            document.querySelectorAll<HTMLButtonElement>('.cheer-buttons button')[tap % 3]!.click();
        }
    });
    await expect(toShown(screen).first()).toHaveCSS('animation-name', 'none');
    await screen.waitForTimeout(2_000);
    const arrived = await readArrived() - before;
    expect(arrived).toBeGreaterThan(0);
    expect(arrived).toBeLessThanOrEqual(3);
});
