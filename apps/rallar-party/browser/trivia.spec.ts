import { expect, test, type Browser, type Page } from '@playwright/test';

import { installPageVisibility, setPageVisibility } from '../../../tests/playwright/page-visibility.ts';
import { setDeviceClockAhead } from '../../../tests/playwright/room-browser-fixture.ts';

const rightAnswers = ['B Octopus', 'C Mercury', 'B Triangle', 'D Nairobi', 'A Twelve'];

async function hostRoom(host: Page): Promise<string> {
    await host.goto('/');
    await host.getByRole('button', { name: 'Host Trivia' }).click();
    await host.getByText('Invite players').click({ timeout: 25000 });
    return await host.getByLabel('Private link').inputValue();
}

async function join(player: Page, link: string): Promise<void> {
    await player.goto(link);
    await player.getByRole('button', { name: 'Join game' }).click();
    await expect(player.getByText(/^Players \(/)).toBeVisible({ timeout: 20000 });
}

async function openPages(browser: Browser, count: number): Promise<readonly Page[]> {
    return Promise.all(Array.from({ length: count }, async () => {
        const opened = await browser.newPage({ viewport: { width: 390, height: 800 } });
        await opened.addInitScript(installPageVisibility);
        return opened;
    }));
}

async function answer(player: Page, choice: string): Promise<void> {
    await player.getByRole('radio', { name: choice }).click();
    await player.getByRole('button', { name: 'Confirm answer' }).click();
}

test('two players with wrong clocks answer, lose a reply, reload and see the answer together', async ({ browser, page }) => {
    test.setTimeout(130000);
    await setDeviceClockAhead(page, 60000);
    await page.setViewportSize({ width: 320, height: 640 });
    const link = await hostRoom(page);
    await expect(page.getByText('1 more player must join before the quiz can start.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start game' })).toBeDisabled();
    const guest = await browser.newPage();
    await setDeviceClockAhead(guest, -60000);
    await join(guest, link);
    expect(new URL(guest.url()).hash).toBe('');
    await expect(page.getByText('Players (2)')).toBeVisible({ timeout: 20000 });
    await guest.getByRole('button', { name: 'Start game' }).click();
    await page.route('**/move-list/requests/*', async (route) => {
        expect((await route.fetch()).status()).toBe(200);
        await route.abort();
    }, { times: 1 });
    await page.getByRole('radio', { name: 'A Seahorse' }).click();
    await page.keyboard.press('ArrowDown');
    await page.getByRole('button', { name: 'Confirm answer' }).click();
    await expect(page.getByText('Answer received · B Octopus')).toBeVisible({ timeout: 10000 });
    await page.reload();
    await expect(page.getByText('Answer received · B Octopus')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Correct answer', { exact: false })).toHaveCount(0);
    await expect(guest.getByText('Time up')).toBeVisible({ timeout: 25000 });
    await expect(guest.getByRole('radio', { name: 'B Octopus' })).toBeDisabled();
    await expect(guest.getByText('Correct answer · B Octopus')).toBeVisible({ timeout: 10000 });
    await expect(guest.getByText('No answer')).toBeVisible();
    await expect(page.getByText('Your answer · B Octopus')).toBeVisible();
    await Promise.all([page, guest].map((player) => player.getByRole('button', { name: 'Next question' }).click()));
    for (const player of [page, guest]) {
        await expect(player.getByText('Question 2 of 5')).toBeVisible();
        await expect(player.getByRole('alert')).toHaveCount(0);
    }
    await guest.close();
});

test('the remaining players start and continue after the host exits', async ({ browser, page }) => {
    test.setTimeout(150000);
    const link = await hostRoom(page);
    const guests = await openPages(browser, 2);
    for (const guest of guests) {
        await join(guest, link);
    }
    const [first, second] = guests;
    await page.getByRole('link', { name: 'Exit game' }).click();
    await expect(first.getByText('Players (2)')).toBeVisible({ timeout: 60000 });
    await first.getByRole('button', { name: 'Start game' }).click();
    await answer(second, 'B Octopus');
    await expect(second.getByText('Answer received · B Octopus')).toBeVisible();
    await answer(first, 'A Seahorse');
    await second.getByRole('button', { name: 'Next question' }).click({ timeout: 10000 });
    await expect(first.getByText('Question 2 of 5')).toBeVisible();
    await Promise.all(guests.map((guest) => guest.close()));
});

test('six players finish a quiz beside a locked phone and a player who leaves, and play again', async ({ browser, page }) => {
    test.setTimeout(380000);
    const link = await hostRoom(page);
    await page.getByText('Invite one watcher').click();
    const watch = await page.getByLabel('Watch link').inputValue();
    const guests = await openPages(browser, 5);
    for (const guest of guests) {
        await join(guest, link);
    }
    const [tv] = await openPages(browser, 1);
    await tv.goto(watch);
    await tv.getByRole('button', { name: 'Watch' }).click();
    await expect(tv.getByText('Players (6)')).toBeVisible({ timeout: 20000 });
    await expect(tv.getByRole('button', { name: 'Start game' })).toHaveCount(0);
    await guests[2].getByRole('button', { name: 'Start game' }).click();

    const phone = guests[0];
    const everyone = [page, ...guests];
    await Promise.all(everyone.map((player) => expect(player.getByText('Question 1 of 5')).toBeVisible()));
    await Promise.all(everyone.map((player) => answer(player, rightAnswers[0])));
    for (const shown of [...everyone, tv]) {
        await expect(shown.getByText('Correct answer · B Octopus')).toBeVisible({ timeout: 10000 });
    }
    await expect(tv.getByRole('radio')).toHaveCount(0);

    await setPageVisibility(phone, 'hidden');
    await page.getByRole('button', { name: 'Next question' }).click();
    const others = everyone.filter((player) => player !== phone);
    await Promise.all(others.map((player) => answer(player, rightAnswers[1])));
    await expect(page.getByText('Correct answer · C Mercury')).toBeVisible({ timeout: 35000 });
    await setPageVisibility(phone, 'visible');
    await expect(phone.getByText('Correct answer · C Mercury')).toBeVisible({ timeout: 20000 });
    await expect(phone.getByText('No answer')).toBeVisible();

    const leaver = guests[4];
    await leaver.close();
    const staying = everyone.filter((player) => player !== leaver);
    for (const question of [3, 4, 5]) {
        await staying[question - 1].getByRole('button', { name: 'Next question' }).click();
        await Promise.all(staying.map((player) => answer(player, rightAnswers[question - 1])));
        await expect(tv.getByText(`Correct answer · ${rightAnswers[question - 1]}`)).toBeVisible({ timeout: 35000 });
    }
    for (const shown of [...staying, tv]) {
        await expect(shown.getByText('5 pts')).toHaveCount(4);
        await expect(shown.getByText('4 pts')).toHaveCount(1);
        await expect(shown.getByText('2 pts')).toHaveCount(1);
    }
    await phone.getByRole('button', { name: 'Play again' }).click({ timeout: 20000 });
    for (const shown of [...staying, tv]) {
        await expect(shown.getByText('Question 1 of 5')).toBeVisible({ timeout: 12000 });
    }
    await Promise.all([tv, ...guests.filter((guest) => guest !== leaver)].map((guest) => guest.close()));
});
