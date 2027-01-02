import { expect, test } from '@playwright/test';

import { setPageVisibility } from '../../../tests/playwright/page-visibility.ts';

import { replaceInvitationElsewhere, sendForgedShow, takeSeats } from './page-modules.ts';
import {
    closeEveryPage,
    CODE,
    HOST_AWAY,
    joinAs,
    nameShow,
    openPerson,
    openScreen,
    openShow,
    putOnScreen,
    readJoinLink
} from './stage-pages.ts';

test.afterEach(({ browser }) => closeEveryPage(browser));

test('a guest and the big screen follow the show without an account', async ({ browser }) => {
    const host = await openShow(browser, 'Friday quiz');
    const screen = await openScreen(browser, host);
    await expect(screen.getByRole('heading', { name: 'Friday quiz' })).toBeVisible();
    await expect(screen.getByAltText(CODE)).toBeVisible();
    const guest = await joinAs(browser, host, 'Ada');
    await expect(guest.getByRole('heading', { name: 'Friday quiz' })).toBeVisible();
    await expect(host.getByRole('listitem')).toHaveText(['Ada', 'Big screen']);
    await expect(host.getByRole('heading', { name: 'In the room: 2' })).toBeInViewport({ ratio: 1 });
    await expect(host.getByRole('listitem').filter({ hasText: 'Ada' })).toBeInViewport({ ratio: 1 });

    for (const line of ['Welcome, everybody!', 'First question']) {
        await putOnScreen(host, line);
        await expect(screen.getByText(line)).toBeVisible();
        await expect(guest.getByText(line)).toBeVisible();
    }
    await expect(guest.getByText('Welcome, everybody!')).toBeHidden();

    const late = await joinAs(browser, host, 'Grace');
    await expect(late.getByText('First question')).toBeVisible();
});

test('a guest whose page was hidden during a change shows the current state again', async ({ browser }) => {
    const host = await openShow(browser, 'Hidden guest');
    const guest = await joinAs(browser, host, 'Ada');
    await putOnScreen(host, 'Before');
    await expect(guest.getByText('Before')).toBeVisible();

    await setPageVisibility(guest, 'hidden');
    await expect(host.getByText('Nobody yet')).toBeVisible();
    await putOnScreen(host, 'While away');
    await expect(host.getByLabel('On the big screen now')).toHaveText('While away');
    await setPageVisibility(guest, 'visible');

    await expect(guest.getByText('While away')).toBeVisible();
});

test('a reload of a guest keeps the place', async ({ browser }) => {
    const host = await openShow(browser, 'Guest reload');
    const guest = await joinAs(browser, host, 'Ada');
    await putOnScreen(host, 'Stay with us');
    expect(new URL(guest.url()).hash).not.toContain('invite');

    await guest.reload();

    await expect(guest.getByText('You’re in, Ada')).toBeVisible();
    await expect(guest.getByText('Stay with us')).toBeVisible();
    await expect(host.getByRole('listitem')).toHaveText(['Ada']);
});

test('a reload of the host continues the same show', async ({ browser }) => {
    const host = await openShow(browser, 'Host reload');
    const screen = await openScreen(browser, host);
    await putOnScreen(host, 'Before the reload');
    await expect(screen.getByText('Before the reload')).toBeVisible();

    await host.reload();

    await expect(host.getByRole('heading', { name: 'Host reload' })).toBeVisible();
    await expect(host.getByLabel('On the big screen now')).toHaveText('Before the reload');
    await putOnScreen(host, 'After the reload');
    await expect(screen.getByText('After the reload')).toBeVisible();
});

test('the host reads what the big screen shows before the first line, and that a reloaded page does not know who is here', async ({ browser }) => {
    const host = await openShow(browser, 'Slow reload');
    await joinAs(browser, host, 'Ada');
    await expect(host.getByLabel('On the big screen now')).toHaveText('The join code');
    // The host's page is no big screen: its label is no large text that moves.
    await expect(host.getByText('On the big screen now')).toHaveCSS('font-weight', '400');
    await expect(host.getByText('In the room: 1')).toBeVisible();
    const server = Promise.withResolvers<void>();
    await host.route(({ pathname }) => pathname.startsWith('/api/'), async (route) => {
        await server.promise;
        await route.continue();
    });
    await host.reload();
    await expect(host.getByText('Shown as soon as this page is connected.')).toBeVisible();
    await expect(host.getByText('Nobody yet')).toBeHidden();
    server.resolve();
    await expect(host.getByText('In the room: 1')).toBeVisible();
});

test('another tab of the host takes the show over, and the first tab can take it back', async ({ browser }) => {
    const first = await openShow(browser, 'Two tabs');
    const guest = await joinAs(browser, first, 'Ada');
    const second = await first.context().newPage();
    await second.goto('/');
    await expect(first.getByText('This show is open in another tab of this browser.')).toBeVisible();
    await putOnScreen(second, 'From the second tab');
    await expect(guest.getByText('From the second tab')).toBeVisible();

    const takeBack = first.getByRole('button', { name: 'Use this tab' });
    await first.keyboard.press('Tab');
    await expect(takeBack).toBeFocused();
    await expect(takeBack).toHaveCSS('outline-color', 'rgb(20, 22, 31)');
    await takeBack.press('Enter');

    await expect(first.getByLabel('On the big screen now')).toHaveText('From the second tab');
    await putOnScreen(first, 'From the first tab');
    await expect(guest.getByText('From the first tab')).toBeVisible();
});

test('followers read that the host is away, and go on when the host is back', async ({ browser }) => {
    const host = await openShow(browser, 'Host away');
    const screen = await openScreen(browser, host);
    const guest = await joinAs(browser, host, 'Ada');
    await expect(screen.getByAltText(CODE)).toBeVisible();

    await setPageVisibility(host, 'hidden');
    await expect(screen.getByText(HOST_AWAY)).toBeVisible();
    await expect(guest.getByText(HOST_AWAY)).toBeVisible();
    await expect(screen.getByAltText(CODE)).toBeHidden();

    await setPageVisibility(host, 'visible');
    await expect(screen.getByText(HOST_AWAY)).toBeHidden();
    await expect(guest.getByText(HOST_AWAY)).toBeHidden();
    await putOnScreen(host, 'Here again');
    await expect(screen.getByText('Here again')).toBeVisible();
    await expect(guest.getByText('Here again')).toBeVisible();
});

test('a newcomer who cannot be given the right does not hold up the others', async ({ browser }) => {
    const host = await openShow(browser, 'One left out');
    const guest = await joinAs(browser, host, 'Ada');
    await expect(guest.getByRole('heading', { name: 'One left out' })).toBeVisible();
    await host.route('**/publication-grants/**', (route) => route.abort());
    const newcomer = await joinAs(browser, host, 'Grace');
    await expect(newcomer.getByText('Getting the show…')).toBeVisible();
    await expect(host.getByText('Not everyone may see the latest yet. Trying again…')).toBeVisible();

    await putOnScreen(host, 'The show goes on');
    await expect(guest.getByText('The show goes on')).toBeVisible();

    await host.unroute('**/publication-grants/**');
    await expect(newcomer.getByText('The show goes on')).toBeVisible();
});

test('a guest cannot send on the show', async ({ browser }) => {
    const host = await openShow(browser, 'Forged line');
    const screen = await openScreen(browser, host);
    const guest = await joinAs(browser, host, 'Mallory');
    await putOnScreen(host, 'The real line');
    await expect(screen.getByText('The real line')).toBeVisible();
    await expect(guest.getByText('The real line')).toBeVisible();

    expect(await sendForgedShow(guest, 'A forged line')).toEqual({ state: 'rejected', reason: 'no-publish-grant' });

    await putOnScreen(host, 'The next line');
    await expect(screen.getByText('The next line')).toBeVisible();
    await expect(guest.getByText('The next line')).toBeVisible();
    await expect(screen.getByRole('heading', { name: 'Forged line' })).toBeVisible();
});

test('a double click on the end asks and ends nothing', async ({ browser }) => {
    const host = await openShow(browser, 'Double click');
    await host.getByRole('button', { name: 'End the show' }).dblclick();
    await expect(host.getByText('Ending the show…')).toBeHidden();
    await putOnScreen(host, 'We go on');
    await expect(host.getByLabel('On the big screen now')).toHaveText('We go on');
    await expect(host.getByRole('button', { name: 'End the show' })).toBeVisible();
});

test('everyone sees that the show has ended, also a guest who was away', async ({ browser }) => {
    const host = await openShow(browser, 'The end');
    const screen = await openScreen(browser, host);
    const guest = await joinAs(browser, host, 'Ada');
    const away = await joinAs(browser, host, 'Grace');
    await setPageVisibility(away, 'hidden');
    await expect(host.getByRole('listitem')).toHaveText(['Ada', 'Big screen']);

    await host.getByRole('button', { name: 'End the show' }).click();
    await host.getByRole('button', { name: 'End it for everyone' }).click();

    await expect(host.getByRole('heading', { name: '“The end” has ended' })).toBeVisible();
    await expect(host.getByText('Nobody can join it any more.')).toBeVisible();
    for (const follower of [screen, guest]) {
        await expect(follower.getByRole('heading', { name: 'The show has ended' })).toBeVisible();
    }
    await setPageVisibility(away, 'visible');
    await expect(away.getByRole('heading', { name: 'The show has ended' })).toBeVisible();
    await guest.reload();
    await expect(guest.getByRole('heading', { name: 'The show has ended' })).toBeVisible();

    await host.getByRole('button', { name: 'Open another show' }).click();
    await nameShow(host, 'The next one');
    const again = await joinAs(browser, host, 'Ada');
    await expect(again.getByRole('heading', { name: 'The next one' })).toBeVisible();
});

test('a replaced invitation asks for a new scan, and the code on the big screen follows', async ({ browser }) => {
    const host = await openShow(browser, 'New code');
    const screen = await openScreen(browser, host);
    await expect(screen.getByAltText(CODE)).toBeVisible();
    const oldLink = await readJoinLink(host);
    const guest = await openPerson(browser, oldLink);
    const roomId = new URLSearchParams(new URL(oldLink).hash.slice(1)).get('room')!;

    await replaceInvitationElsewhere(host, roomId);
    await guest.getByLabel('Your name').fill('Ada');
    await guest.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(
        guest.getByText('This code no longer works. If the show is still on, scan the code on the big screen again.')
    ).toBeVisible();

    await expect(host.getByLabel('Link for guests')).not.toHaveValue(oldLink);
    const newCode = await host.getByAltText(CODE).getAttribute('src');
    await expect(screen.getByAltText(CODE)).toHaveAttribute('src', newCode!);
    await joinAs(browser, host, 'Ada');
});

test('a full show says so', async ({ browser }) => {
    const host = await openShow(browser, 'Full house');
    const guest = await openPerson(browser, await readJoinLink(host));
    await expect(guest.getByLabel('Your name')).toBeVisible();
    await takeSeats(guest, 17);

    await guest.getByLabel('Your name').fill('Ada');
    await guest.getByRole('button', { name: 'Join', exact: true }).click();

    await expect(guest.getByText('The show is full, and no place will open soon. Follow it on the big screen.'))
        .toBeVisible();
});

test('a server that cannot be reached says so, and the next try gets in', async ({ browser }) => {
    const host = await openShow(browser, 'Lost network');
    const guest = await openPerson(browser, await readJoinLink(host));
    await guest.getByLabel('Your name').fill('Ada');
    await guest.route('**/api/**', (route) => route.abort());
    await guest.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(guest.getByText('Can’t reach the server. Check your connection and try again.')).toBeVisible();

    await guest.unroute('**/api/**');
    await guest.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(guest.getByText('You’re in, Ada')).toBeVisible();
});
