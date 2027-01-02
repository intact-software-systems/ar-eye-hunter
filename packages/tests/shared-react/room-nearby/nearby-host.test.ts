// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import { NearbyHost } from '@shared-react/room-nearby/nearby-host.tsx';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { NearbyRoomRequest } from '@shared/api/nearby/nearby-room.ts';

const roomRef = { applicationId: 'cards', workspaceId: 'default', groupId: 'room' };
const handle = 'ab12cd'.padEnd(64, '0');
const hidden = 'This party is hidden. Only people with the link can join.';
let container: HTMLElement;
let leaveScreen: () => Promise<void>;
/** Every change the page asks of the server's list. */
let changes: NearbyRoomRequest[];
let answerStop: () => Response;
let answerAdvertise: () => Promise<Response>;
let applicants: { application: string; displayName: string; }[];
let decisions: string[];
let answerDecision: () => Response;

beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.spyOn(rallar, 'session').mockReturnValue({
        clientId: 'host',
        username: 'Alex Berg',
        sessionId: 'session',
        guestRoom: roomRef,
        accessToken: 'fixture',
        expiresAtEpochMs: 60000
    });
    // The player stays signed in. A sign-out would end the listing.
    vi.spyOn(rallar.auth, 'onChange').mockReturnValue(() => {});
    changes = [];
    answerStop = () => Response.json({ status: 'stopped' });
    answerAdvertise = async () => Response.json({ status: 'active', handle, expiresAtEpochMs: Date.now() + 60_000 });
    applicants = [];
    decisions = [];
    vi.stubGlobal('fetch', async (url: string, { method, body }: RequestInit) => {
        if (method !== 'POST') {
            return Response.json(applicants);
        }
        if (url.includes('/admissions')) {
            decisions.push(JSON.parse(String(body)).action);
            return answerDecision();
        }
        const change: NearbyRoomRequest = JSON.parse(String(body));
        changes.push(change);
        return change.action === 'stop'
            ? answerStop()
            : await answerAdvertise();
    });
    container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(createElement(NearbyHost, { roomRef, subject: 'party' })));
    leaveScreen = () => act(async () => root.unmount());
});

afterEach(async () => {
    await leaveScreen();
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function button(name: string) {
    return Array.from(container.querySelectorAll('button')).find((element) => element.textContent === name);
}

async function press(name: string) {
    await act(async () => button(name)!.click());
}

function status() {
    return container.querySelector('[role=status]')?.textContent;
}

async function turnOn(name: string) {
    await press('Let people nearby find this party');
    container.querySelector('input')!.value = name;
    await press('Turn on');
    await vi.waitFor(() => expect(status()).toContain('Visible nearby'));
}

it('starts hidden, and explains who sees what before the host can turn it on', async () => {
    expect(status()).toBe(hidden);
    expect(container.querySelector('input')).toBeNull();

    await press('Let people nearby find this party');
    expect(container.textContent).toContain('Not your own name');
    expect(container.textContent).toContain('strangers');
    expect(container.textContent).toContain('approve');
    expect(container.querySelector('input')!.value).toBe('');
    expect(document.activeElement?.textContent).toBe('People nearby');
    expect(status()).toBe(hidden);

    await press('Not now');
    expect(status()).toBe(hidden);
    expect(container.querySelector('input')).toBeNull();
    expect(changes).toEqual([]);
});

it('shows the party only after Turn on, under the typed name, and Turn off withdraws it', async () => {
    await turnOn('Green sofa');
    expect(changes).toEqual([{ action: 'advertise', label: 'Green sofa' }]);
    expect(status()).toBe('Visible nearby as “Green sofa”.');
    expect(container.textContent).toContain('ab12cd');
    expect(document.activeElement?.textContent).toBe('People nearby');
    expect(container.querySelector('button')?.textContent).toBe('Turn off');

    await press('Turn off');
    await vi.waitFor(() => expect(status()).toBe(hidden));
    expect(changes.at(-1)).toEqual({ action: 'stop', handle });

    await press('Let people nearby find this party');
    expect(container.querySelector('input')!.value).toBe('');
});

it('withdraws the party when the host leaves the screen', async () => {
    await turnOn('Green sofa');
    await leaveScreen();
    await vi.waitFor(() => expect(changes.at(-1)).toEqual({ action: 'stop', handle }));
});

it('keeps the form open and the party hidden when the name cannot be shown', async () => {
    await press('Let people nearby find this party');
    container.querySelector('input')!.value = 'Zero\u200bwidth';
    await press('Turn on');
    expect(container.querySelector('[role=alert]')?.textContent).toContain('up to 32 characters');
    expect(container.querySelector('input')!.value).toBe('Zero\u200bwidth');
    expect(changes).toEqual([]);
});

it('does not call the party hidden while its withdrawal is unconfirmed', async () => {
    await turnOn('Green sofa');
    answerStop = () => Response.json({ status: 'unavailable' });
    await press('Turn off');
    await vi.waitFor(() => expect(button('Let people nearby find this party')).toBeDefined());
    expect(status()).toContain('up to a minute');
    expect(status()).not.toContain('hidden');
});

it('withdraws the party when the host turns it off while it is still starting', async () => {
    const answer = Promise.withResolvers<Response>();
    answerAdvertise = () => answer.promise;
    await press('Let people nearby find this party');
    container.querySelector('input')!.value = 'Green sofa';
    await press('Turn on');
    expect(status()).toBe('Turning on…');
    await press('Turn off');
    expect(status()).not.toContain('Visible');

    await act(async () => answer.resolve(Response.json({ status: 'active', handle, expiresAtEpochMs: Date.now() + 60_000 })));
    await vi.waitFor(() => expect(status()).toBe(hidden));
    expect(changes).toEqual([{ action: 'advertise', label: 'Green sofa' }, { action: 'stop', handle }]);
});

it('says that open requests end and the code changes while the page is in the background', async () => {
    await turnOn('Green sofa');
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    await vi.waitFor(() => expect(status()).toContain('Paused'));
    expect(status()).toContain('open requests have ended');
    expect(status()).toContain('new code');

    visibility.mockReturnValue('visible');
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    await vi.waitFor(() => expect(status()).toContain('Visible nearby'));
});

const ava = { application: 'a1b2c3'.padEnd(64, '0'), displayName: 'Ava' };

function requestStatus() {
    return Array.from(container.querySelectorAll('[role=status]')).at(-1)?.textContent;
}

async function decideOnAva(decision: 'Approve' | 'Decline') {
    applicants = [ava];
    await turnOn('Green sofa');
    const name = decision + ' Ava a1b2c3';
    const choose = () => container.querySelector<HTMLElement>('[aria-label="' + name + '"]');
    await vi.waitFor(() => expect(choose()).not.toBeNull());
    choose()!.focus();
    await act(async () => choose()!.click());
}

it.each(
    [
        { decision: 'Approve', result: 'approved', notice: 'Ava can come in now.' },
        { decision: 'Decline', result: 'declined', notice: 'Ava was declined.' }
    ] as const
)('confirms $decision and keeps the keyboard at the requests', async ({ decision, result, notice }) => {
    answerDecision = () => {
        applicants = [];
        return Response.json({ status: result });
    };
    await decideOnAva(decision);
    await vi.waitFor(() => expect(requestStatus()).toBe(notice + ' Nobody is asking to join.'));
    expect(document.activeElement?.textContent).toBe('Join requests');
});

it('never says that a friend can come in when the approval failed', async () => {
    answerDecision = () => Response.json({ status: 'full' });
    await decideOnAva('Approve');
    await vi.waitFor(() => expect(container.querySelector('[role=alert]')?.textContent).toContain('No seats remain'));
    expect(container.textContent).not.toContain('can come in now');
});

it('confirms a decision that succeeds on the second try, and only then', async () => {
    answerDecision = () => Response.json({}, { status: 503 });
    await decideOnAva('Approve');
    await vi.waitFor(() => expect(button('Retry decision')?.disabled).toBe(false));
    expect(container.textContent).not.toContain('can come in now');

    answerDecision = () => {
        applicants = [];
        return Response.json({ status: 'approved' });
    };
    await press('Retry decision');
    await vi.waitFor(() => expect(requestStatus()).toBe('Ava can come in now. Nobody is asking to join.'));
    expect(decisions).toEqual(['approve', 'approve']);
    expect(document.activeElement?.textContent).toBe('Join requests');
});
