import { expect, test, type Page } from '@playwright/test';
import { checkersTitle, createInvitation, play, readBoard, reconnect, register, startTable } from './players.ts';
const opening = [['a3', 'b4'], ['b6', 'a5'], ['b2', 'a3'], ['a7', 'b6'], ['b4', 'c5']];

async function playOpening(host: Page, guest: Page) {
    for (const [i, path] of opening.entries()) {
        await play(i % 2 ? guest : host, path);
        for (const page of [host, guest]) {
            await expect(page.getByRole('listitem')).toHaveCount(i + 1, { timeout: 10000 });
        }
    }
}

test('resigning during a multi-jump restores the last accepted board', async ({ browser }) => {
    test.setTimeout(90000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest);
    await playOpening(host, guest);
    const accepted = await readBoard(host);
    await play(guest, ['b6', 'd4']);
    await expect(guest.getByRole('button', { name: 'd4 ivory' })).toBeVisible();
    await expect(guest.getByRole('button', { name: 'b2 empty available' })).toBeVisible();
    await guest.getByRole('button', { name: 'Resign', exact: true }).click();
    await guest.getByText('Confirm resignation').click();
    await expect(guest.getByText('You lost')).toBeVisible();
    await expect(host.getByText('You won')).toBeVisible();
    for (const page of [host, guest]) {
        await expect(page.getByRole('listitem')).toHaveText(opening.map((path) => path.join('–')));
        expect.soft(await readBoard(page)).toEqual(accepted);
        const board = page.getByRole('group', { name: 'Checkers board' });
        expect.soft(
            await board.getByRole('button').evaluateAll((buttons) =>
                buttons.some((square) => getComputedStyle(square, '::after').borderTopWidth !== '0px')
            )
        ).toBe(false);
    }
    await guest.close();
    await host.close();
});

test('two accounts share complete turns, recover and rematch', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    const { link, code } = await startTable(host, guest);
    const third = await browser.newPage();
    await third.goto('/');
    await third.getByRole('button', { name: 'Join with code' }).click();
    await register(third);
    await third.getByLabel('Table link').fill(link);
    await third.getByLabel('Join code').fill(code);
    await third.getByRole('button', { name: 'Join table' }).click();
    await expect(third.getByRole('alert')).toBeVisible();
    await third.close();
    await guest.addStyleTag({ content: 'ol { max-height: 40px }' });
    await playOpening(host, guest);
    const jump = ['b6', 'd4', 'b2'];
    await play(guest, jump);
    for (const page of [host, guest]) {
        await expect(page.getByRole('listitem')).toHaveCount(6, { timeout: 10000 });
    }
    const history = guest.getByRole('list');
    await expect.poll(() => history.evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
    await history.evaluate((list) => {
        list.scrollTop = 0;
    });
    await guest.context().setOffline(true);
    await expect(guest.getByText(/Reconnecting/).first()).toBeVisible();
    expect.soft(await history.evaluate((list) => list.scrollTop)).toBe(0);
    await guest.context().setOffline(false);
    for (const page of [host, guest]) {
        await expect(page.getByRole('button', { name: /^b2 ivory/ })).toHaveCount(1);
        await expect(page.getByRole('listitem')).toHaveText([...opening, jump].map((path) => path.join('–')));
    }
    await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible({ timeout: 20000 });
    expect(await readBoard(guest)).toEqual(await readBoard(host));
    await host.getByRole('button', { name: 'Resign', exact: true }).click();
    await host.getByText('Confirm resignation').click();
    await expect(guest.getByText('You won')).toBeVisible();
    await expect(host.getByText('You lost')).toBeVisible();
    for (const page of [host, guest]) {
        await page.getByRole('button', { name: 'Rematch' }).click();
    }
    await play(guest, ['a3', 'b4']);
    await expect(host.getByRole('listitem')).toHaveText(['a3–b4']);
    let guestDepartures = 0;
    guest.on('request', (request) => {
        if (
            request.method() === 'POST' &&
            /\/groups\/[^/]+\/sessions\/[^/]+\/disconnect\/requests\//.test(new URL(request.url()).pathname)
        ) {
            guestDepartures++;
        }
    });
    await guest.setViewportSize({ width: 390, height: 844 });
    await host.getByRole('button', { name: 'Game library' }).click();
    const status = guest.getByRole('status');
    await expect(status).toContainText(/Your friend left|table has closed/, { timeout: 25000 });
    const ink = await guest.getByRole('heading').evaluate((heading) => getComputedStyle(heading).color);
    expect(ink).not.toBe(await guest.evaluate(() => getComputedStyle(document.documentElement).backgroundColor));
    await expect.soft(status).toHaveCSS('color', ink);
    await expect.poll(() => guestDepartures).toBe(1);
    await guest.getByRole('button', { name: /Game library/ }).click();
    await guest.getByRole('button', { name: 'Join with code' }).click();
    await expect(guest.getByText(/Signed in as/)).toBeVisible();
    expect(guestDepartures).toBe(1);
    await guest.close();
    await host.close();
});

test('one browser session blocks a second tab until the host finishes closing its table', async ({ page }) => {
    const { link } = await createInvitation(page, checkersTitle);
    const other = await page.context().newPage();
    await other.goto(link);
    await expect(other.getByRole('alert')).toContainText(/already open/);
    await expect(other.getByRole('button', { name: 'Create account' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Ready' })).toBeEnabled();
    await other.getByRole('button', { name: 'Game library' }).click();

    const archive = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await page.route('**/groups/*/requests/*', async (route) => {
        if (route.request().method() === 'PUT' && route.request().postDataJSON().status === 'archived') {
            archive.resolve();
            await release.promise;
        }
        await route.continue();
    });
    try {
        await page.getByRole('button', { name: 'Game library' }).click();
        await archive.promise;
        await other.getByRole('button', { name: 'Join with code' }).click();
        await expect(other.getByRole('alert')).toContainText(/already open/);
        await expect(other.getByRole('button', { name: 'Sign in' })).toBeDisabled();
    }
    finally {
        release.resolve();
    }
    await expect(other.getByText(/Signed in as/)).toBeVisible();
    await expect(other.getByRole('alert')).toHaveCount(0);
    await expect(other.getByRole('button', { name: 'Join table' })).toBeEnabled();
});

test('a guest Morris mill survives idle synchronization and is discarded on resignation', async ({ browser }) => {
    test.setTimeout(90000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest, /Morris/);
    await play(host, ['b2']);
    await play(guest, ['d7']);
    await play(host, ['a7']);
    await play(guest, ['d5']);
    await play(host, ['a1']);
    await play(guest, ['d6']);
    await expect(guest.getByText('Mill! Remove a stone')).toBeVisible();
    const board = guest.getByRole('group', { name: /Morris board/ });
    await expect(board.getByText('d', { exact: true })).toBeVisible({ timeout: 1000 });
    await expect(board.getByText('6', { exact: true })).toBeVisible({ timeout: 1000 });

    // Leave the choice open across the guest's five-second idle snapshot request.
    await guest.waitForTimeout(6500);
    await expect(guest.getByRole('button', { name: 'a7 Ivory available' })).toBeVisible({ timeout: 1000 });
    await expect(guest.getByRole('button', { name: 'd6 Onyx' })).toBeVisible();
    await guest.getByRole('button', { name: 'Resign', exact: true }).click();
    await guest.getByText('Confirm resignation').click();
    await expect(guest.getByText('You lost')).toBeVisible();
    await expect(host.getByText('You won')).toBeVisible();
    for (const page of [host, guest]) {
        await expect(page.getByRole('button', { name: 'd6 empty', exact: true })).toBeDisabled();
        await expect(page.getByText('Onyx 7')).toBeVisible();
        await expect(page.getByRole('listitem')).toHaveText(['b2', 'd7', 'a7', 'd5', 'a1']);
    }
    await guest.close();
    await host.close();
});

test('two Morris players capture, reconnect, fly, finish and swap sides', async ({ browser }) => {
    test.setTimeout(150000);
    const host = await browser.newPage();
    const guest = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const { link } = await startTable(host, guest, /Morris/);
    expect(new URL(link).searchParams.get('game')).toBe('nine-mens-morris');
    const moves = [
        'b2',
        'd7',
        'a7',
        'd5',
        'a1',
        'd6×a7',
        'g1',
        'a4',
        'd1×a4',
        'f6',
        'd2',
        'b6×b2',
        'd3×d7',
        'd7×a1',
        'a1×d6',
        'd6×a1',
        'a1×d6',
        'd6×d3',
        'd2–d3',
        'd7–g7',
        'd3–d2',
        'g7–d7×d2',
        'g1–f4',
        'd7–a7',
        'f4–g1×a7',
        'f6–f4',
        'g1–b4',
        'f4–f6×a1'
    ];
    for (const [i, move] of moves.entries()) {
        const player = i % 2 ? guest : host;
        const [motion, remove] = move.split('×');
        await play(player, motion.split('–'));
        if (remove) {
            await expect(player.getByText('Mill! Remove a stone')).toBeVisible();
            await expect(player.getByRole('listitem')).toHaveCount(i);
            const stone = player.getByRole('button', { name: new RegExp('^' + remove + ' ') });
            if (player === guest) {
                await stone.tap();
            }
            else {
                await stone.click();
            }
        }
        for (const page of [host, guest]) {
            await expect(page.getByRole('listitem')).toHaveCount(i + 1);
        }
        if (i === 17) {
            await reconnect(guest);
            await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible();
        }
    }
    await expect(host.getByText('You lost')).toBeVisible();
    await expect(guest.getByText('You won')).toBeVisible();
    for (const page of [host, guest]) {
        await expect(page.getByRole('listitem')).toHaveText(moves);
        await page.getByText('Rematch', { exact: true }).click();
    }
    await play(guest, ['d7']);
    await expect(host.getByRole('listitem')).toHaveText(['d7']);
    expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await guest.close();
    await host.close();
});

test('an edited game in a table link is rejected and the original link still works', async ({ browser }) => {
    const host = await browser.newPage();
    const guest = await browser.newPage();
    const [creation, { link, code }] = await Promise.all([
        host.waitForResponse('**/groups/requests/*'),
        createInvitation(host, /Morris/)
    ]);
    const { group } = await creation.json();
    expect(group.metadata.gameId).toBe('nine-mens-morris');
    expect(group.metadata.rulesVersion).toBe(1);
    const edited = new URL(link);
    edited.searchParams.set('game', 'checkers');

    await guest.goto(edited.href);
    await register(guest);
    await guest.getByLabel('Join code').fill(code);
    const join = guest.getByRole('button', { name: 'Join table' });
    await join.click();
    await expect(guest.getByRole('alert')).toContainText(/different game/i);
    await expect(guest.getByRole('button', { name: 'Ready' })).toHaveCount(0);

    await guest.getByLabel('Table link').fill(link);
    await join.click();
    await expect(guest.getByRole('heading', { name: /Morris/ })).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Ready' })).toBeEnabled();
    await guest.close();
    await host.close();
});

test('a newer host rules version is rejected before Ready and the seat is released', async ({ browser }) => {
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await host.route('**/groups/requests/*', async (route) => {
        const body = route.request().postDataJSON();
        await route.continue({
            postData: JSON.stringify({ ...body, metadata: { ...body.metadata, rulesVersion: 2 } })
        });
    });
    const { link, code } = await createInvitation(host, /Reversi/);
    await guest.goto(link);
    await register(guest);
    await guest.getByLabel('Join code').fill(code);
    const departure = guest.waitForResponse((response) =>
        response.request().method() === 'PUT' &&
        /\/groups\/[^/]+\/members\/[^/]+\/requests\//.test(new URL(response.url()).pathname)
    );
    await guest.getByRole('button', { name: 'Join table' }).click();
    await expect(guest.getByRole('alert')).toContainText(/rules have changed/);
    await expect(guest.getByRole('button', { name: 'Ready' })).toHaveCount(0);
    expect((await departure).ok()).toBe(true);
    await guest.close();
    await host.close();
});

test('friends host and reopen a private table without registration', async ({ page, browser }) => {
    test.setTimeout(180000);
    await page.goto('/');
    await page.getByRole('button', { name: checkersTitle }).click();
    await page.getByRole('button', { name: 'Friend' }).click();
    await expect(page.getByLabel('Username')).toBeHidden();
    await page.getByRole('button', { name: 'Host private table' }).click();
    await page.getByText('Invite players').click({ timeout: 30000 });
    const invitation = await page.getByLabel('Private link').inputValue();
    const guest = await browser.newPage();
    await guest.goto(invitation);
    await expect(guest.getByLabel('Username')).toHaveCount(0);
    await expect.poll(() => new URL(guest.url()).hash === '').toBe(true);
    await expect(guest.getByText('Checkers · Open seats: 1', { exact: true })).toBeVisible();
    await guest.getByRole('button', { name: 'Join private table' }).click();
    await guest.getByRole('button', { name: 'Ready' }).click({ timeout: 30000 });
    await page.getByRole('button', { name: 'Ready' }).click();
    await expect(page.getByText('Your turn', { exact: true })).toBeVisible({ timeout: 30000 });
    await play(page, ['a3', 'b4']);
    await expect(guest.getByText('Your turn', { exact: true })).toBeVisible();
    await guest.reload();
    await expect(guest.getByText('Your turn', { exact: true })).toBeVisible({ timeout: 30000 });

    const departure = guest.waitForEvent('load');
    await guest.getByRole('button', { name: 'Game library' }).click();
    await departure;
    await expect(page.getByText('Your friend left. The table has closed.')).toBeVisible();
    // The guest session of the player who stays ends now. Its page waits for their choice.
    await page.waitForTimeout(2000);
    await expect(page.getByText('Your friend left. The table has closed.')).toBeVisible();
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Game library' }).click()]);
    await expect(page.getByRole('button', { name: 'Play with friends' })).toBeVisible({ timeout: 30000 });
    await guest.close();
});

test('the friends library hosts a private multiplayer table and restores the saved account on exit', async ({ page }) => {
    test.setTimeout(150000);
    await page.goto('/');
    const friends = page.getByRole('button', { name: 'Play with friends' });
    await friends.click();
    await register(page);
    const signedIn = page.getByText(/Signed in as/);
    const name = await signedIn.innerText();
    await page.getByRole('combobox', { name: 'Private game' }).selectOption('ludo');
    await page.getByRole('button', { name: '3 players' }).click();
    await page.getByRole('button', { name: 'Host private table' }).click();
    await page.getByRole('button', { name: 'Ready' }).click({ timeout: 30000 });
    await expect(page.getByText(/1 of 3 ready/)).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('Invite players')).toBeVisible();
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Game library' }).click()]);
    await expect(friends).toBeVisible({ timeout: 30000 });
    await friends.click();
    await expect(signedIn).toHaveText(name, { useInnerText: true, timeout: 20000 });
});
