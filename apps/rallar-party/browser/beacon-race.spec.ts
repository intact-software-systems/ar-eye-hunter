import {
    expect,
    test,
    type Browser,
    type Page
} from '@playwright/test';

import { beaconCourses, type BeaconCourse } from '../public-description.ts';
import { pasteInvitation } from './paste-invitation.ts';

interface RacePages {
    readonly host: Page;
    readonly guest: Page;
    readonly viewer: Page;
}

async function typeWord(page: Page) {
    const field = page.getByRole('textbox', { name: 'Type the word' });
    const word = await page.getByTestId('beacon-target').innerText({ timeout: 15000 });
    await field.pressSequentially(word);
    await expect(field).toHaveValue('');
    return word;
}

async function joinRace(page: Page, link: string, watch = false) {
    await page.goto('/beacon-dash');
    await pasteInvitation(page.getByLabel('Private invitation'), link);
    await page.getByRole('button', { name: watch ? 'Watch' : 'Join game', exact: true }).click();
}

/** Two players and a watcher in one room, and the race just started by the guest. */
async function startRace(host: Page, browser: Browser, course: BeaconCourse): Promise<RacePages> {
    await host.goto('/beacon-dash');
    await host.getByLabel('Course').selectOption(course);
    await host.getByRole('button', { name: 'Host Beacon Dash' }).click();
    await expect(host.getByText('Waiting for at least two players.')).toBeVisible({ timeout: 30000 });
    await expect(host.getByRole('button', { name: 'Start race' })).toBeDisabled();
    await host.getByText('Invite players').click();
    const guest = await browser.newPage();
    const viewer = await browser.newPage();
    await joinRace(guest, await host.getByLabel('Private link').inputValue());
    await host.getByText('Invite one watcher').click();
    await joinRace(viewer, await host.getByLabel('Watch link').inputValue(), true);
    await expect(viewer.getByText('Watching', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(viewer.getByRole('button', { name: 'Start race' })).toHaveCount(0);
    await expect(viewer.getByText('Players here · 2')).toBeVisible();
    await guest.getByRole('button', { name: 'Start race' }).click({ timeout: 15000 });
    for (const page of [host, guest, viewer]) {
        await expect(page.getByText('Heat 1 / 5')).toBeVisible();
    }
    return { host, guest, viewer };
}

test('two players race five heats with a reload, a lost answer, a watcher and a rematch', async ({ page, browser }) => {
    test.setTimeout(300000);
    const { host, guest, viewer } = await startRace(page, browser, 'en');
    const keyboard = host.getByRole('textbox', { name: 'Type the word' });
    await keyboard.click();
    await expect(host.getByText('Get ready', { exact: false })).toBeVisible();
    await expect(host.getByTestId('beacon-target')).toBeVisible({ timeout: 15000 });
    await expect(keyboard).toBeFocused();
    const [first, second] = await Promise.all([typeWord(host), typeWord(guest)]);
    expect(first).toBe(second);
    await typeWord(host);
    await expect(host.getByTestId('beacon-progress')).toHaveText('Windows lit · 2');
    for (const other of [guest, viewer]) {
        await expect(other.getByText('Alba · Windows lit · 2')).toBeVisible();
    }
    await expect(viewer.getByTestId('beacon-target')).toHaveCount(0);
    await expect(host.getByText('Dawn · Windows lit · 1')).toBeVisible();
    await guest.reload();
    await expect(guest.getByTestId('beacon-progress')).toHaveText('Windows lit · 1', { timeout: 15000 });
    let lostAnswers = 0;
    await host.route('**/move-list**', async (route) => {
        if (lostAnswers === 0 && route.request().postData()?.includes('"score"')) {
            lostAnswers += 1;
            await route.fetch();
            await route.abort();
        }
        else {
            await route.continue();
        }
    });
    for (let heat = 1; heat <= 4; heat++) {
        await expect(host.getByText('Heat ' + heat + ' / 5')).toBeVisible();
        const player = heat % 2 === 1 ? guest : host;
        await expect(player.getByText('Leaders · Alba', { exact: false })).toBeVisible({ timeout: 40000 });
        await expect(player.locator('ol li')).toHaveCount(2);
        await expect(viewer.getByRole('button', { name: 'Next heat' })).toHaveCount(0);
        await player.getByRole('button', { name: 'Next heat' }).click();
    }
    expect(lostAnswers).toBe(1);
    for (const racer of [host, guest, viewer]) {
        await expect(racer.getByText('Final standings')).toBeVisible({ timeout: 40000 });
        await expect(racer.getByText('Every racer’s page confirmed the result.')).toBeVisible({ timeout: 20000 });
        await expect(racer.locator('ol li')).toHaveText(await host.locator('ol li').allTextContents());
    }
    await expect(host.locator('ol li').first()).toContainText('Alba');
    await expect(host.locator('ol li').first()).not.toContainText('Points · 0');
    await expect(viewer.getByRole('button', { name: 'Play again' })).toHaveCount(0);
    await guest.getByRole('button', { name: 'Play again' }).click();
    await expect(host.getByTestId('beacon-progress')).toHaveText('Windows lit · 0', { timeout: 12000 });
    expect(await typeWord(host)).not.toBe(first);
    await expect(viewer.getByText('Alba · Windows lit · 1')).toBeVisible();
    await host.getByRole('button', { name: 'Remove watcher' }).click();
    await expect(host.getByText(/Watcher removed/)).toBeVisible({ timeout: 10000 });
});

for (const course of beaconCourses.filter((id) => id !== 'en')) {
    test(course + ' counts the words of both racers', async ({ page, browser }) => {
        test.setTimeout(120000);
        const { host, guest } = await startRace(page, browser, course);
        await Promise.all([typeWord(host), typeWord(guest)]);
        await typeWord(guest);
        for (const racer of [host, guest]) {
            await expect(racer.getByText('Leaders · Dawn', { exact: false })).toBeVisible({ timeout: 40000 });
        }
    });
}
