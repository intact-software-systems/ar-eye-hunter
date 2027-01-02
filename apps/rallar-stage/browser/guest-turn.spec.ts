import { expect, test, type Browser, type Page } from '@playwright/test';

import { setPageVisibility } from '../../../tests/playwright/page-visibility.ts';

import { hasDrawn, recordDrawnTexts } from './drawn-texts.ts';
import { letSend, readRole, sendForgedShow, sendGuestLine } from './page-modules.ts';
import { readTraffic, sendRawFrame } from './page-traffic.ts';
import { closeEveryPage, HOST_AWAY, joinAs, openScreen, openShow, putOnScreen } from './stage-pages.ts';
import { ask } from './take-part.ts';

const ON_STAGE = 'You’re on stage';
const RIGHTS = '**/publication-grants/**';
const QUESTIONS_OPEN = 'What would you like to ask?';

test.afterEach(({ browser }) => closeEveryPage(browser));

test('a guest invited from a question puts a line on every page, and follows again afterwards', async ({ browser }) => {
    const host = await openShow(browser, 'Guest on stage');
    const screen = await openScreen(browser, host);
    const maja = await joinAs(browser, host, 'Maja');
    const jonas = await joinAs(browser, host, 'Jonas');
    await host.getByRole('button', { name: 'Take questions' }).click();
    await ask(maja, 'Can I pick the next round?');
    const rights = Promise.withResolvers<void>();
    await host.route(RIGHTS, async (route) => {
        await rights.promise;
        await route.continue();
    });
    await host.getByRole('button', { name: 'Invite Maja up' }).click();
    await expect(maja.getByText('Getting you on stage…')).toBeVisible();
    await expect(maja.getByLabel('Your line for the big screen')).toBeHidden();
    await expect(host.getByText('Getting Maja on stage…')).toBeVisible();
    rights.resolve();
    await expect(maja.getByRole('heading', { name: ON_STAGE })).toBeVisible();
    await expect(host.getByText('What Maja sends goes straight to everyone.')).toBeVisible();
    for (const other of [screen, jonas]) {
        await expect(other.getByText('Maja is on stage')).toBeVisible();
    }

    await say(maja, 'The next round is music!');
    for (const other of [screen, jonas]) {
        await expect(other.getByText('The next round is music!')).toBeVisible();
    }
    await expect(host.getByLabel('On the big screen now')).toHaveText('Maja: The next round is music!');
    await expect(maja.getByText('Your line is in the show: “The next round is music!”')).toBeVisible();

    await host.getByRole('button', { name: 'Take the stage back' }).click();
    await expect(host.getByLabel('On the big screen now')).toBeFocused();
    await expect(screen.getByText(QUESTIONS_OPEN)).toBeVisible();
    await expect(maja.getByLabel('Your question to the host')).toBeVisible();
    await expect.poll(() => readRole(maja)).toBe('subscriber');
    await putOnScreen(host, 'Thank you, Maja');
    await expect(maja.getByText('Thank you, Maja')).toBeVisible();
});

test('only the guest on stage changes the big screen, and only its line', async ({ browser }) => {
    const { host, screen, maja, turnId } = await openTurn(browser);
    const jonas = await joinAs(browser, host, 'Jonas');
    await expect(jonas.getByText('Maja is on stage')).toBeVisible();
    for (const carrier of ['ws', 'rtc'] as const) {
        expect(await sendGuestLine(jonas, { turnId, text: 'Not invited', carrier }))
            .toEqual({ state: 'rejected', reason: 'no-publish-grant' });
    }

    // Even with the right, given by mistake, while the host's page cannot take it back.
    await host.route(`${RIGHTS}/revoke/**`, (route) => route.abort());
    await letSend(host, readRoomId(maja), 'Jonas');
    await expect.poll(() => readRole(jonas)).toBe('publisher-subscriber');
    for (const page of [screen, host]) {
        await recordDrawnTexts(page);
    }
    for (const carrier of ['ws', 'rtc'] as const) {
        const refused = `Jonas over ${carrier}`;
        expect(await sendGuestLine(jonas, { turnId, text: refused, carrier })).toMatchObject({ state: 'acknowledged' });
        for (const page of [screen, host]) {
            await expectArrived(page, carrier, refused);
        }
        // Of the same form and over the same route, and drawn after the other one would have been.
        const text = `Maja over ${carrier}`;
        expect(await sendGuestLine(maja, { turnId, text, carrier })).toMatchObject({ state: 'acknowledged' });
        for (const page of [screen, host]) {
            await expect(page.getByText(text)).toBeVisible();
            expect(await hasDrawn(page, text)).toBe(true);
            expect(await hasDrawn(page, refused)).toBe(false);
        }
    }

    expect(await sendForgedShow(maja, 'A whole show')).toMatchObject({ state: 'acknowledged' });
    for (const page of [screen, host]) {
        expect(await readTraffic(page, { direction: 'received', text: 'A whole show' })).not.toEqual([]);
    }
    await say(maja, 'Only a line');
    for (const page of [screen, host]) {
        await expect(page.getByText('Only a line')).toBeVisible();
        expect(await hasDrawn(page, 'A whole show')).toBe(false);
    }
    await expect(screen.getByRole('heading', { name: 'On stage' })).toBeVisible();
});

test('no line of an ended turn is shown, over the server or between the devices', async ({ browser }) => {
    const { host, screen, maja, turnId } = await openTurn(browser);
    for (const carrier of ['ws', 'rtc'] as const) {
        expect(await sendGuestLine(maja, { turnId, text: `During, over ${carrier}`, carrier }))
            .toMatchObject({ state: 'acknowledged' });
        await expect(screen.getByText(`During, over ${carrier}`)).toBeVisible();
    }
    const [frame] = await readTraffic(maja, { carrier: 'ws', direction: 'sent', text: 'During, over ws' });
    await host.route(`${RIGHTS}/revoke/**`, (route) => route.abort());
    await host.getByRole('button', { name: 'Take the stage back' }).click();
    await expect(screen.getByAltText('Code to scan with a phone to join the show')).toBeVisible();
    await expect(screen.getByText('During, over rtc')).toBeHidden();

    // The platform still lets these through, so the pages themselves leave them out.
    for (const page of [screen, host, maja]) {
        await recordDrawnTexts(page);
    }
    for (const carrier of ['ws', 'rtc'] as const) {
        const text = `Too late, over ${carrier}`;
        expect(await sendGuestLine(maja, { turnId, text, carrier })).toMatchObject({ state: 'acknowledged' });
        await expectArrived(screen, carrier, text);
        await expectArrived(host, carrier, text);
    }

    await host.unroute(`${RIGHTS}/revoke/**`);
    await expect.poll(() => readRole(maja)).toBe('subscriber');
    for (const carrier of ['ws', 'rtc'] as const) {
        expect(await sendGuestLine(maja, { turnId, text: 'Refused', carrier }))
            .toEqual({ state: 'rejected', reason: 'no-publish-grant' });
    }
    // The server refuses also a browser that does not ask its own copy of the rights.
    const { id: { msgId } } = JSON.parse(frame!);
    const nextId = crypto.randomUUID();
    await sendRawFrame(maja, frame!.replaceAll(msgId, nextId).replaceAll('During, over ws', 'Past every rule'));
    await expect.poll(async () => await readTraffic(maja, { carrier: 'ws', direction: 'received', text: nextId }))
        .toContainEqual(expect.stringContaining('no-publish-grant'));

    const next = 'The show goes on';
    await putOnScreen(host, next);
    for (const page of [screen, host, maja]) {
        await expect(page.getByText(next)).toBeVisible();
        expect(await hasDrawn(page, next)).toBe(true);
        expect(await hasDrawn(page, 'Too late')).toBe(false);
    }
    expect(await readTraffic(screen, { direction: 'received', text: next })).not.toEqual([]);
    expect(await readTraffic(screen, { direction: 'received', text: 'Past every rule' })).toEqual([]);
});

test('the host takes the right back again after a request failed, and after a reload', async ({ browser }) => {
    const { host, maja } = await openTurn(browser);
    let failures = 0;
    await host.route(`${RIGHTS}/revoke/**`, (route) => {
        failures += 1;
        return route.abort();
    }, { times: 1 });
    await host.getByRole('button', { name: 'Take the stage back' }).click();
    await expect.poll(() => readRole(maja)).toBe('subscriber');
    expect(failures).toBe(1);

    await invite(host, 'Maja');
    await expect(maja.getByText(ON_STAGE)).toBeVisible();
    await host.route(`${RIGHTS}/revoke/**`, (route) => route.abort());
    await host.getByRole('button', { name: 'Take the stage back' }).click();
    await expect(host.getByText('Not everything is up to date yet. Trying again…')).toBeVisible();
    expect(await readRole(maja)).toBe('publisher-subscriber');
    // Blocked until the new page is at work, so that only this one can take the right back.
    await host.reload();
    await expect(host.getByText('Not everything is up to date yet. Trying again…')).toBeVisible();
    expect(await readRole(maja)).toBe('publisher-subscriber');
    await host.unroute(`${RIGHTS}/revoke/**`);
    await expect.poll(() => readRole(maja)).toBe('subscriber');
});

test('the guest goes on with the turn and the draft after a lock and a reload', async ({ browser }) => {
    const { host, screen, maja } = await openTurn(browser);
    const field = maja.getByLabel('Your line for the big screen');
    await field.fill('Half a li');
    await setPageVisibility(maja, 'hidden');
    await expect(host.getByText('Maja is away. Wait a moment, or take the stage back.')).toBeVisible();
    await setPageVisibility(maja, 'visible');
    await expect(host.getByText('Maja is away.')).toBeHidden();
    await expect(field).toHaveValue('Half a li');

    await maja.reload();
    await expect(field).toHaveValue('Half a li');

    await setPageVisibility(maja, 'hidden');
    await maja.context().setOffline(true);
    await setPageVisibility(maja, 'visible');
    await say(maja, 'Out of reach');
    await expect(maja.getByText(toKeptText('Out of reach'))).toBeVisible();
    await maja.context().setOffline(false);
    await expect(screen.getByText('Out of reach')).toBeVisible();
    await say(maja, 'A whole line');
    await expect(screen.getByText('A whole line')).toBeVisible();
    await maja.reload();
    await expect(maja.getByText('Your line is in the show: “A whole line”')).toBeVisible();

    await maja.close();
    await expect(host.getByText('Maja is away.')).toBeVisible();
    await host.getByRole('button', { name: 'Take the stage back' }).click();
    await expect(screen.getByText('A whole line')).toBeHidden();
});

test('a turn outlasts the absence and the reload of the host, and a newcomer gets the last line', async ({ browser }) => {
    const { host, screen, maja } = await openTurn(browser);
    await setPageVisibility(host, 'hidden');
    await expect(maja.getByText(HOST_AWAY)).toBeVisible();
    await say(maja, 'Is the host gone?');
    await expect(screen.getByText('Is the host gone?')).toBeVisible();
    await expect(maja.getByText(toKeptText('Is the host gone?'))).toBeVisible();
    await setPageVisibility(host, 'visible');
    await expect(maja.getByText('Your line is in the show: “Is the host gone?”')).toBeVisible();

    await host.reload();
    await expect(host.getByLabel('On the big screen now')).toHaveText('Maja: Is the host gone?');
    const newcomer = await joinAs(browser, host, 'Jonas');
    await expect(newcomer.getByText('Is the host gone?')).toBeVisible();
    await say(maja, 'Welcome back');
    await expect(newcomer.getByText('Welcome back')).toBeVisible();
    await expect(host.getByLabel('On the big screen now')).toHaveText('Maja: Welcome back');
});

test('the host invites only guests, one at a time, and can end the show during a turn', async ({ browser }) => {
    const { host, screen, maja } = await openTurn(browser);
    const choice = host.getByLabel('Guest to invite up');
    await expect(choice.getByRole('option')).toHaveText(['Choose a guest', 'Maja']);
    await expect(choice).toBeDisabled();
    await expect(host.getByLabel('Next line')).toBeHidden();
    await host.getByRole('button', { name: 'End the show' }).click();
    await host.getByRole('button', { name: 'End it for everyone' }).click();
    for (const follower of [screen, maja]) {
        await expect(follower.getByRole('heading', { name: 'The show has ended' })).toBeVisible();
    }
});

test('the longest name and line fit on the big screen, and the host has every control in sight', async ({ browser }) => {
    const host = await openShow(browser, 'A show with quite a long name for a whole evening of fun');
    const screen = await openScreen(browser, host);
    const name = 'W'.repeat(24);
    const maja = await joinAs(browser, host, name);
    await host.getByRole('button', { name: 'Take questions' }).click();
    for (const guestName of ['Ada', 'Grace', 'Jonas']) {
        const guest = await joinAs(browser, host, guestName);
        await ask(guest, 'DONAUDAMPFSCHIFFFAHRTSGESELLSCHAFT '.repeat(4).slice(0, 120));
        await expect(host.getByRole('button', { name: `Invite ${guestName} up` })).toBeAttached();
    }
    for (const control of ['End the show', 'Close questions', 'Put it on the screen', 'Copy the link']) {
        await expect(host.getByRole('button', { name: control })).toBeInViewport({ ratio: 1 });
    }
    await expect(host.getByRole('button', { name: 'Invite up', exact: true })).toBeInViewport({ ratio: 1 });
    await invite(host, name);
    await expect(maja.getByText(ON_STAGE)).toBeVisible();
    for (const line of ['W'.repeat(120), 'DONAUDAMPFSCHIFFFAHRTSGESELLSCHAFT '.repeat(4).slice(0, 120)]) {
        await say(maja, line);
        const onScreen = host.getByLabel('On the big screen now');
        await expect(onScreen).toContainText(line);
        expect(await onScreen.evaluate(({ scrollHeight, clientHeight }) => scrollHeight - clientHeight)).toBe(0);
        for (const control of ['Take the stage back', 'End the show', 'Copy the link']) {
            await expect(host.getByRole('button', { name: control })).toBeInViewport({ ratio: 1 });
        }
        for (const size of [{ width: 1280, height: 720 }, { width: 1920, height: 790 }]) {
            await screen.setViewportSize(size);
            for (const text of [`${name} is on stage`, line]) {
                await expect(screen.getByText(text)).toBeInViewport({ ratio: 1 });
            }
            await expect(screen.getByAltText('Code to scan with a phone to join the show')).toBeInViewport({
                ratio: 1
            });
        }
    }
});

test('a guest with the name of the big screen can be invited from a question', async ({ browser }) => {
    const host = await openShow(browser, 'Namesakes');
    await openScreen(browser, host);
    const guest = await joinAs(browser, host, 'Big screen');
    await expect(host.getByRole('heading', { name: 'In the room: 2' })).toBeVisible();
    const choices = host.getByLabel('Guest to invite up').getByRole('option');
    await expect(choices).toHaveText(['Choose a guest']);
    await host.getByRole('button', { name: 'Take questions' }).click();
    await ask(guest, 'Am I a screen?');
    await host.getByRole('button', { name: 'Invite Big screen up' }).click();
    await expect(guest.getByRole('heading', { name: ON_STAGE })).toBeVisible();
});

/** A show with Maja on stage, who came up from the list of guests. */
async function openTurn(browser: Browser) {
    const host = await openShow(browser, 'On stage');
    const screen = await openScreen(browser, host);
    const maja = await joinAs(browser, host, 'Maja');
    await expect(screen.getByRole('heading', { name: 'On stage' })).toBeVisible();
    await invite(host, 'Maja');
    await expect(maja.getByText(ON_STAGE)).toBeVisible();
    await expect(screen.getByText('Maja is on stage')).toBeVisible();
    const [state] = await readTraffic(screen, { direction: 'received', text: 'turnId' });
    return { host, screen, maja, turnId: Number(/turnId\\*":(\d+)/u.exec(state!)![1]) };
}

async function invite(host: Page, name: string): Promise<void> {
    await host.getByLabel('Guest to invite up').selectOption({ label: name });
    await host.getByRole('button', { name: 'Invite up', exact: true }).click();
}

function toKeptText(line: string): string {
    return `This phone keeps “${line}” and sends it to the host as soon as the host is in reach.`;
}

async function say(guest: Page, line: string): Promise<void> {
    await guest.getByLabel('Your line for the big screen').fill(line);
    await guest.getByRole('button', { name: 'Put it on the screen' }).click();
}

function readRoomId(guest: Page): string {
    return new URLSearchParams(new URL(guest.url()).hash.slice(1)).get('room')!;
}

async function expectArrived(page: Page, carrier: 'ws' | 'rtc', text: string): Promise<void> {
    await expect.poll(async () => await readTraffic(page, { carrier, direction: 'received', text })).not.toEqual([]);
}
