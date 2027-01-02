import {
    expect,
    test,
    type Browser,
    type Page
} from '@playwright/test';

import type { BeaconCourse } from '../../rallar-party/public-description.ts';
import { host, join } from '../browser/evening.ts';
import {
    addBeaconPoints,
    collectBeaconCourt,
    raceBeaconCourt,
    returnFromBeacon,
    startBeaconCourt
} from './beacon.ts';

interface Evening {
    readonly course: BeaconCourse;
    readonly guestNames: readonly string[];
}

/** The page hosts the evening, and each guest joins it. */
async function gather(page: Page, browser: Browser, { course, guestNames }: Evening) {
    await host(page, course);
    await page.getByText('Invite players').click();
    const invitation = await page.getByLabel('Private link').inputValue();
    const guests: Page[] = [];
    for (const name of guestNames) {
        const guest = await browser.newPage();
        await join(guest, invitation, name);
        guests.push(guest);
    }
    return guests;
}

for (
    const { ending, guestNames, leavers } of [
        { ending: 'two racers finish', guestNames: ['Bea'], leavers: 0 },
        { ending: 'two of three racers finish after the third left', guestNames: ['Bea', 'Cam'], leavers: 1 }
    ]
) {
    test(`on a six-seat court ${ending}, and the evening collects once`, async ({ page, browser }) => {
        const guests = await gather(page, browser, { course: 'en', guestNames });
        try {
            const players = [page, ...guests];
            const totals = new Map<Page, number>();
            await startBeaconCourt(players);
            const staying = players.slice(0, players.length - leavers);
            await raceBeaconCourt(players, { leaver: players[staying.length] });
            for (const player of staying) {
                await returnFromBeacon(player, players.length);
            }
            addBeaconPoints(players, totals);
            await collectBeaconCourt(page);
            for (const [player, points] of totals) {
                await expect(player.getByText('Evening points · ' + points, { exact: true })).toBeVisible();
            }
        }
        finally {
            await Promise.all(guests.map((guest) => guest.close()));
        }
    });
}

test('a two-person kana court reconnects after an outage and closes with the evening', async ({ page, browser }) => {
    const [guest] = await gather(page, browser, { course: 'ja-kana', guestNames: ['Bea'] });
    try {
        await expect(guest.getByRole('region', { name: 'Table 4' })).toContainText('日本語 · かな');
        await startBeaconCourt([page, guest]);
        await guest.context().setOffline(true);
        await expect(guest.getByText(/Connection lost/)).toBeVisible();
        await guest.context().setOffline(false);
        await expect(guest.getByText(/Connection lost/)).toHaveCount(0);
        await page.getByRole('link', { name: 'Return to Game Night' }).click();
        await page.getByRole('button', { name: 'Close Game Night' }).click();
        await page.getByRole('button', { name: 'Confirm close' }).click();
        await expect(guest.getByText('Your seat at this table has ended.')).toBeVisible();
        await expect(guest.getByText('This race has started.', { exact: false })).toHaveCount(0);
        await expect(guest.getByTestId('beacon-target')).toHaveCount(0);
    }
    finally {
        await guest.close();
    }
});
