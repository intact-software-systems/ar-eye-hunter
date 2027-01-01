import { expect, test, type Page, type Request } from '@playwright/test';

import { setDeviceClockAhead } from '../../../tests/playwright/room-browser-fixture.ts';

test('host and guest confirm privately, reload and reveal', async ({ browser, page }) => {
    test.setTimeout(130000);
    await setDeviceClockAhead(page, 60000);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Host Trivia' }).click();
    await page.getByText('Invite players').click({ timeout: 18000 });
    const link = await page.getByLabel('Private link').inputValue();
    const guest = await browser.newPage();
    await setDeviceClockAhead(guest, -60000);
    await guest.goto(link);
    await expect(guest.getByRole('button', { name: 'Join game' })).toBeVisible();
    expect(new URL(guest.url()).hash).toBe('');
    await guest.getByRole('button', { name: 'Join game' }).click();
    await expect(page.getByText('Players (2)')).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Start game' }).click();
    await page.getByRole('radio', { name: 'A Seahorse' }).click();
    await page.keyboard.press('ArrowDown');
    await guest.getByRole('radio', { name: 'A Seahorse' }).click();
    const attempts: string[] = [];
    await guest.route('**/api/games/**/requests/*', async (route) => {
        attempts.push(route.request().url());
        if (attempts.length === 1) {
            await route.abort('failed');
            return;
        }
        await route.continue();
    });
    let lost: Request | undefined;
    let receipt: string | undefined;
    await page.route('**/api/games/**/requests/*', async (route) => {
        lost = route.request();
        receipt = await (await route.fetch()).text();
        await route.abort('failed');
    }, { times: 1 });
    await Promise.all([page.getByText('Confirm answer').click(), guest.getByText('Confirm answer').click()]);
    await guest.getByText('Retry action').click({ timeout: 10000 });
    await expect(page.getByRole('status')).toHaveText('Answer received · B Octopus');
    await expect(guest.getByRole('status')).toHaveText('Answer received · A Seahorse');
    expect(attempts).toEqual([attempts[0], attempts[0]]);
    await guest.reload();
    await expect(guest.getByText(/^(Answer received|Your answer) · A Seahorse$/)).toBeVisible({ timeout: 20000 });
    await expect(guest.getByText('Correct answer · B Octopus')).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('Your answer · B Octopus')).toBeVisible();
    if (!lost) {
        throw new Error('Missing intercepted answer');
    }
    const replay = await page.request.fetch(lost);
    expect(await replay.text()).toBe(receipt);
    const second = await page.context().newPage();
    await second.goto(page.url());
    await expect(second.getByText('Your answer · B Octopus')).toBeVisible({ timeout: 18000 });
    await page.getByText('Next question').click();
    await expect(guest.getByText('Question 2 of 5')).toBeVisible();
    // A second connection can supersede the first tab's clock. Race the authenticated
    // HTTP commands directly so the server still has to fence both submissions.
    const { authorization, 'x-client-id': clientId } = await lost.allHeaders();
    const { revision, action } = lost.postDataJSON();
    const command = { authorization, clientId, revision, action, url: lost.url() };
    const results = await Promise.all([page, second].map((tab, index) =>
        tab.evaluate(async ({ command, letter }) => {
            const { authorization, clientId, revision, action, url } = command;
            const response = await fetch(new URL(crypto.randomUUID(), url), {
                method: 'POST',
                headers: { authorization, 'x-client-id': clientId, 'content-type': 'application/json' },
                body: JSON.stringify({ revision, action: { ...action, position: 2, letter } })
            });
            return (await response.json()).error;
        }, { command, letter: index ? 'A' : 'D' })
    ));
    expect(results.filter((error) => error === null)).toHaveLength(1);
    expect(results).toContain('Answer unavailable or already recorded.');
    const accepted = results[0] === null ? 'D' : 'A';
    for (const tab of [page, second]) {
        await expect(tab.getByRole('status')).toContainText('Answer received · ' + accepted, { timeout: 10000 });
    }
    await second.close();
    await guest.close();
});

test('the remaining players start and continue after the host exits', async ({ browser, page }) => {
    test.setTimeout(150000);
    await page.goto('/');
    await page.getByRole('button', { name: 'Host Trivia' }).click();
    await page.getByText('Invite players').click({ timeout: 25000 });
    const link = await page.getByLabel('Private link').inputValue();
    const guests = [await browser.newPage(), await browser.newPage()];
    for (const guest of guests) {
        await guest.goto(link);
        await guest.getByRole('button', { name: 'Join game' }).click();
        await expect(guest.getByText('Waiting for the host')).toBeVisible({ timeout: 20000 });
    }
    const [first, second] = guests;
    await page.getByRole('link', { name: 'Exit game' }).click();
    await first.getByRole('button', { name: 'Start game' }).click({ timeout: 60000 });
    const choice = second.getByRole('radio', { name: 'B Octopus' });
    await choice.click({ timeout: 15000 });
    await second.route('**/api/games/**', (route) => route.abort());
    await expect(second.getByText('Connection lost')).toBeVisible({ timeout: 15000 });
    await expect(choice).toBeChecked();
    await second.unroute('**/api/games/**');
    await second.getByRole('button', { name: 'Confirm answer' }).click();
    await expect(second.getByText('Your answer · B Octopus')).toBeVisible({ timeout: 30000 });
    await second.getByRole('button', { name: 'Next question' }).click();
    await expect(first.getByText('Question 2 of 5')).toBeVisible({ timeout: 15000 });
    await Promise.all(guests.map((guest) => guest.close()));
});

test('the development server refuses the private pack', async ({ request }) => {
    const response = await request.get('/server/pilot-pack.ts');
    expect([403, 404]).toContain(response.status());
});

test('six players finish five timed questions, recover a host interruption and consent to a rematch', async ({ browser, page }) => {
    test.setTimeout(380000);
    await page.goto('/');
    await page.getByText('Host Trivia').click();
    await page.getByText('Invite players').click({ timeout: 25000 });
    const link = await page.getByLabel('Private link').inputValue();
    await page.getByText('Invite one watcher').click();
    const watch = await page.getByLabel('Watch link').inputValue();
    expect(watch).not.toContain(new URLSearchParams(new URL(link).hash.slice(1)).get('join')!);
    const guests: Page[] = [];
    for (let index = 0; index < 5; index++) {
        const guest = await browser.newPage();
        await guest.goto('/');
        await expect(guest.getByText(/Open seats:/)).toHaveCount(0);
        await guest.getByLabel('Private invitation').fill(link);
        if (index === 0) {
            await expect(guest.getByText(/Open seats: 5/)).toBeVisible();
            await expect(page.getByText('Players (1)')).toBeVisible();
        }
        await guest.getByText('Join game').click();
        await expect(guest.getByText('Waiting for the host')).toBeVisible({ timeout: 18000 });
        guests.push(guest);
    }
    await expect(page.getByText('Players (6)')).toBeVisible({ timeout: 10000 });
    const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await tv.goto(watch);
    await tv.getByRole('button', { name: 'Watch' }).click();
    await expect(tv.getByText('Players (6)')).toBeVisible({ timeout: 20000 });
    await page.getByText('Start game').click();
    const players = [page, ...guests];
    const hostReturn = page.url();
    for (const position of [1, 2, 3, 4, 5]) {
        await Promise.all(
            players.map((player) =>
                expect(player.getByText('Question ' + position + ' of 5')).toBeVisible({ timeout: 12000 })
            )
        );
        if (position === 1) {
            await Promise.all(
                players.slice(0, 5).map(async (player) => {
                    await player.getByRole('radio', { name: 'B Octopus' }).click();
                    await player.getByText('Confirm answer').click();
                    await expect(player.getByText('Answer received · B Octopus')).toBeVisible({ timeout: 15000 });
                })
            );
            await expect(tv.getByRole('list', { name: 'Choices' })).toBeVisible();
            await expect(tv.getByRole('radio')).toHaveCount(0);
            await inspectViews(players, tv, false);
            await page.goto('about:blank');
        }
        if (position === 2) {
            await expect(tv.getByText('Question 2 of 5')).toBeVisible();
            await page.getByText('Invite one watcher').click();
            await page.getByText('Remove watcher').click();
            await expect(page.getByText('Watcher removed.')).toBeVisible({ timeout: 10000 });
            await expect(tv.getByText('Checking your seat', { exact: false })).toBeVisible({ timeout: 10000 });
            await expect(tv.getByRole('heading')).toHaveCount(0);
            await tv.close();
        }
        await expect(guests[4].getByText('No answer')).toBeVisible({ timeout: 35000 });
        if (position === 1) {
            await page.goto(hostReturn);
            await expect(tv.getByText('Correct answer · B Octopus')).toBeVisible({ timeout: 12000 });
            await expect(page.getByText('Standings', { exact: true })).toBeVisible({ timeout: 20000 });
            await inspectViews(players, tv, true);
        }
        await expect(page.getByText('Standings', { exact: true })).toBeVisible({ timeout: 12000 });
        if (position !== 5) {
            await page.getByText('Next question').click();
        }
    }
    await expect(page.getByText('1 pt')).toHaveCount(5);
    await Promise.all(players.map((player) => player.getByText('Play again').click()));
    await expect(guests[4].getByText('Ready for rematch')).toBeVisible({ timeout: 18000 });
    await page.getByText('Start rematch').click();
    await expect(page.getByText('Question 1 of 5')).toBeVisible({ timeout: 12000 });
    await Promise.all(guests.map((guest) => guest.close()));
});

async function inspectViews(players: readonly Page[], tv: Page, revealed: boolean) {
    await Promise.all([...players, tv].map(async (page, index) => {
        // Publication settings are polled below the same path and have no game view.
        const game = new URL(page.url()).searchParams.get('game');
        if (!game) {
            throw new Error('Missing Trivia room');
        }
        const path = '/api/games/rallar-party/default/' + encodeURIComponent(game);
        const response = await page.waitForResponse((r) =>
            r.ok() && r.request().method() === 'GET' && new URL(r.url()).pathname === path
        );
        const { view } = await response.json();
        const round = page === tv ? view.screen : view.round;
        expect(round.reveal).toEqual(revealed ? expect.objectContaining({ correct: 'B' }) : null);
        expect(round.standings).toHaveLength(revealed ? 6 : 0);
        expect(JSON.stringify(view)).not.toMatch(/sessionId|answers|Mercury/);
        if (page === tv) {
            expect(view.round).toBeNull();
            expect(Object.keys(round).sort()).toEqual([
                'closes',
                'opens',
                'position',
                'question',
                'reveal',
                'standings'
            ]);
        }
        else {
            expect(round.answer).toBe(index === 5 ? null : 'B');
        }
    }));
}
