// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

import { PlayerRoomPage, ROOM_ONE, WHAT_VIEWERS_SEE } from './player-room-page.ts';

const LINK = 'https://game.example/watch#viewing-1';
let page: PlayerRoomPage;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
    (window as { happyDOM?: { setURL(url: string): void; }; }).happyDOM!.setURL('https://game.example/room?room=one#table');
    page = new PlayerRoomPage();
});
afterEach(async () => {
    await page.close();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

async function pass(ms: number): Promise<void> {
    await act(async () => void await vi.advanceTimersByTimeAsync(ms));
}

describe('agreeing', () => {
    it('waits for the first read without offering anything', async () => {
        const read = Promise.withResolvers<void>();
        page.beforeRead = () => read.promise;
        await page.show();
        expect(page.text('status')).toContain('Checking');
        expect(page.buttons()).toEqual([]);
        await act(async () => read.resolve());
        expect(page.buttons()).toEqual(['I agree']);
    });

    it('says what it means before the button', async () => {
        await page.show();
        const [terms] = page.container.textContent!.split('I agree');
        for (
            const term of [
                WHAT_VIEWERS_SEE,
                'Anyone who gets the link can watch without joining',
                'every player has agreed',
                'Any player can stop it at once',
                'stays when you close this page or are away',
                'ends when you take it back, leave the room or change role',
                'and when the players agree to something else',
                'already saw or recorded cannot be taken back'
            ]
        ) {
            expect(terms).toContain(term);
        }
    });

    it('leads from nobody to everybody, then to the link, and back when this player stops it', async () => {
        await page.show();
        expect(page.text('status')).toContain('0 of 2. You have not agreed.');
        await page.press('I agree');
        expect(page.changes).toEqual([{ room: 'one', action: 'agree', subjectId: 'match-1' }]);
        expect(page.text('status')).toContain('1 of 2. You agreed. Nobody outside can watch');
        expect([page.link(), page.buttons()]).toEqual([undefined, ['Take back my agreement']]);

        await page.change({ agreed: ['ada', 'ben'] });
        expect(page.text('status')).toContain('2 of 2. You agreed. Anyone with the link can watch');
        expect(page.link()).toBe(LINK);
        expect(page.container.textContent).not.toMatch(/ada|ben/u);

        await page.press('Stop the viewing');
        expect(page.changes.at(-1)).toEqual({ room: 'one', action: 'withdraw' });
        expect([page.link(), page.buttons()]).toEqual([undefined, ['I agree']]);
    });

    it('takes no second press while the first is on its way, but lets the player take it back', async () => {
        await page.show();
        page.beforeAnswer = () => new Promise(() => {});
        await page.press('I agree');
        expect(page.button('I agree')!.disabled).toBe(true);
        const answer = Promise.withResolvers<void>();
        page.beforeAnswer = () => answer.promise;
        await page.press('Take back my agreement');
        expect(page.changes.map(({ action }) => action)).toEqual(['agree', 'withdraw']);
        await page.press('Take back my agreement');
        await page.press('I agree');
        expect(page.changes).toHaveLength(2);
        await act(async () => answer.resolve());
        expect(page.text('status')).toContain('You have not agreed.');
        expect([page.buttons(), page.button('I agree')!.disabled]).toEqual([['I agree'], false]);
    });

    it('says that an agreement may have arrived when its answer was lost, and lets the player take it back', async () => {
        await page.show();
        page.beforeAnswer = () => Promise.reject(new TypeError('connection lost'));
        await page.press('I agree');
        expect(page.text('status')).toContain('We do not know whether your agreement arrived.');
        expect(page.text('status')).not.toMatch(/You have not agreed|Nobody outside can watch/u);
        expect(page.buttons()).toEqual(['I agree', 'Take back my agreement']);
        page.beforeAnswer = async () => undefined;
        await page.press('Take back my agreement');
        expect(page.changes.at(-1)).toEqual({ room: 'one', action: 'withdraw' });
        expect(page.text('status')).toContain('You have not agreed. Nobody outside can watch');
        expect(page.buttons()).toEqual(['I agree']);
    });

    it('says that the player agreed once a read shows it, though the answer was lost', async () => {
        await page.show();
        page.beforeAnswer = () => Promise.reject(new TypeError('connection lost'));
        await page.press('I agree');
        await page.change({ subjectId: 'match-1', agreed: ['ada'] });
        expect(page.text('status')).toContain('1 of 2. You agreed. Nobody outside can watch');
        expect(page.buttons()).toEqual(['Take back my agreement']);
    });

    it('keeps the way to take it back open when the answer to that was lost too', async () => {
        await page.show();
        page.beforeAnswer = () => new Promise(() => {});
        await page.press('I agree');
        page.beforeAnswer = () => Promise.reject(new TypeError('connection lost'));
        await page.press('Take back my agreement');
        expect(page.text('status')).toContain('We do not know whether you took your agreement back.');
        page.beforeAnswer = async () => undefined;
        await page.press('Take back my agreement');
        expect(page.changes.map(({ action }) => action)).toEqual(['agree', 'withdraw', 'withdraw']);
        expect([page.text('status'), page.buttons()]).toEqual([expect.stringContaining('You have not agreed.'), ['I agree']]);
    });

    it('lets the player take it back while nothing can be read', async () => {
        await page.show();
        page.beforeAnswer = page.beforeRead = () => Promise.reject(new TypeError('connection lost'));
        await page.press('I agree');
        await page.change({});
        await pass(2_500);
        expect(page.text('status')).toBe('We do not know whether your agreement arrived.');
        expect(page.buttons()).toEqual(['Take back my agreement']);
        page.beforeAnswer = page.beforeRead = async () => undefined;
        await page.press('Take back my agreement');
        expect(page.changes.at(-1)).toEqual({ room: 'one', action: 'withdraw' });
        expect([page.text('status'), page.text('alert')]).toEqual([expect.stringContaining('You have not agreed.'), undefined]);
    });

    it.each([
        ['agreed when the page was last able to read', true],
        ['may have agreed before this page was opened', false]
    ])('lets somebody take it back who %s', async (_, wasRead) => {
        page.subjectId = 'match-1';
        page.agreed = ['ada'];
        const lose = () => Promise.reject(new TypeError('connection lost'));
        page.beforeRead = wasRead ? async () => undefined : lose;
        await page.show();
        page.beforeRead = lose;
        await page.change({});
        await pass(2_500);
        expect(page.text('status')).toContain('cannot see who has agreed');
        expect(page.buttons()).toEqual(['Take back my agreement']);
        await page.press('Take back my agreement');
        expect(page.changes).toEqual([{ room: 'one', action: 'withdraw' }]);
    });

    it('does not doubt an agreement again once a read has shown it', async () => {
        await page.show();
        page.beforeAnswer = () => Promise.reject(new TypeError('connection lost'));
        await page.press('I agree');
        await page.change({ subjectId: 'match-1', agreed: ['ada'] });
        expect(page.text('alert')).toBeUndefined();
        await page.change({ subjectId: 'match-2', agreed: ['ben'] });
        expect(page.text('status')).toContain('You have not agreed.');
        expect(page.buttons()).toEqual(['I agree']);
    });

    it.each(
        [
            ['somebody withdrew', () => page.change({ withdrawalCount: 1 }), 'You have not agreed.', ['I agree']],
            ['the players agreed to something else', () => page.change({ subjectId: 'match-2', agreed: ['ben'] }), 'You have not agreed.', ['I agree']],
            ['the player became a spectator', () => page.becomeSpectator(), 'Only players can agree.', []]
        ] as const
    )('no longer doubts an unanswered agreement once %s, because the server refuses it now', async (_, change, state, buttons) => {
        await page.show();
        page.beforeAnswer = () => Promise.reject(new TypeError('connection lost'));
        await page.press('I agree');
        await change();
        expect(page.text('status')).toContain(state);
        expect(page.buttons()).toEqual(buttons);
    });

    it('no longer doubts an unanswered withdrawal once a read shows it', async () => {
        page.subjectId = 'match-1';
        page.agreed = ['ada'];
        await page.show();
        page.beforeAnswer = () => Promise.reject(new TypeError('connection lost'));
        await page.press('Take back my agreement');
        await page.change({});
        expect(page.text('status')).toContain('We do not know whether you took your agreement back.');
        await page.change({ agreed: [], withdrawalCount: 1 });
        expect(page.text('status')).toContain('You have not agreed.');
        expect([page.text('alert'), page.buttons()]).toEqual([undefined, ['I agree']]);
    });

    it('tells in plain words that the server did not answer in time', async () => {
        await page.show();
        page.beforeAnswer = () => new Promise(() => {});
        await page.press('I agree');
        await pass(10_000);
        expect(page.text('alert')).toBe('The server did not answer in time.');
    });

    it('keeps the keyboard’s place in the panel when the pressed button goes away', async () => {
        await page.show();
        page.button('I agree')!.focus();
        await page.press('I agree');
        expect(page.button('I agree')).toBeUndefined();
        expect(document.activeElement?.getAttribute('role')).toBe('status');
    });

    it('tells why the server refused', async () => {
        await page.show();
        page.refusal = 'stale-choice';
        await page.press('I agree');
        expect(page.text('alert')).toContain('decide again');
        expect(page.button('I agree')!.disabled).toBe(false);
    });

    it.each([['behind', -60_000], ['ahead', 5 * 60 * 60_000]])('lets a guest agree whose device has its clock %s', async (_, offsetMs) => {
        const serverEpochMs = Date.UTC(2027, 0, 2);
        vi.spyOn(Date, 'now').mockReturnValue(serverEpochMs + offsetMs);
        page.guestLease = { admittedAtEpochMs: serverEpochMs - 1_000, expiresAtEpochMs: serverEpochMs - 1_000 + ROOM_GUEST_LIFETIME_MS };
        page.serverEpochMs = serverEpochMs;
        await page.show();
        expect(page.buttons()).toEqual(['I agree']);
    });

    it('goes by the clock of the device until the page knows the server’s time', async () => {
        page.guestLease = { admittedAtEpochMs: Date.now() - 1_000, expiresAtEpochMs: Date.now() - 1_000 + ROOM_GUEST_LIFETIME_MS };
        page.serverEpochMs = undefined;
        await page.show();
        expect(page.buttons()).toEqual(['I agree']);
    });

    it('lets a guest with a slow clock agree as soon as the page knows the server’s time', async () => {
        const serverEpochMs = Date.now();
        vi.spyOn(Date, 'now').mockReturnValue(serverEpochMs - 60_000);
        page.guestLease = { admittedAtEpochMs: serverEpochMs - 1_000, expiresAtEpochMs: serverEpochMs - 1_000 + ROOM_GUEST_LIFETIME_MS };
        page.serverEpochMs = undefined;
        await page.show();
        expect(page.text('status')).toContain('Only players can agree.');
        page.serverEpochMs = serverEpochMs;
        await pass(1_000);
        expect(page.buttons()).toEqual(['I agree']);
    });

    it('gives a spectator no agreement to make, no terms and no link', async () => {
        page.subjectId = 'match-1';
        page.agreed = ['ben'];
        await page.show();
        await page.becomeSpectator();
        expect(page.text('status')).toContain('Only players can agree. Anyone with the link can watch');
        expect([page.link(), page.buttons()]).toEqual([undefined, []]);
        expect(page.container.querySelector('ul')).toBeNull();
    });

    it('lets somebody who agreed take it back even when they cannot agree', async () => {
        page.subjectId = 'match-1';
        page.agreed = ['ada'];
        await page.show();
        await page.becomeSpectator();
        expect(page.buttons()).toEqual(['Stop the viewing']);
        await page.press('Stop the viewing');
        expect(page.changes).toEqual([{ room: 'one', action: 'withdraw' }]);
    });
});

describe('the line that stays while the panel is closed', () => {
    it('starts closed, counts who agreed, and says as long as others can watch that they can', async () => {
        await page.show();
        expect(page.container.querySelector('details')!.open).toBe(false);
        expect(page.line()).toBe('Let people watch');
        await page.change({ subjectId: 'match-1', agreed: ['ben'] });
        expect(page.line()).toBe('Let people watch · 1 of 2 agreed');
        await page.change({ agreed: ['ada', 'ben'] });
        expect(page.line()).toBe('Let people watch · Others can watch now');
        await page.show({ subjectId: 'match-2' });
        expect(page.line()).toBe('Let people watch');
    });

    it('does not fall silent while an open viewing cannot be read', async () => {
        page.subjectId = 'match-1';
        page.agreed = ['ada', 'ben'];
        await page.show();
        page.beforeRead = () => Promise.reject(new TypeError('connection lost'));
        await page.change({});
        await pass(2_500);
        expect(page.line()).toBe('Let people watch · Others may be watching');
    });
});

describe('when the players agreed to something else than the page shows', () => {
    beforeEach(async () => {
        page.subjectId = 'match-1';
        page.agreed = ['ada', 'ben'];
        await page.show({ subjectId: 'match-1' });
        await page.show({ subjectId: 'match-2', score: '5-5' });
    });

    it('asks for a new agreement, shows no link and lets the player leave the old one', () => {
        expect(page.container.textContent).toContain('needs a new agreement');
        expect(page.text('status')).toContain('0 of 2. Your agreement is for the other one. Nobody outside can watch');
        expect([page.link(), page.buttons()]).toEqual([undefined, ['I agree', 'Take back my agreement']]);
    });

    it('sends nothing of the new subject until everybody agreed to it', async () => {
        await pass(5_000);
        expect(page.sent.filter((view) => view.includes('5-5'))).toEqual([]);
        await page.press('I agree');
        expect(page.changes).toEqual([{ room: 'one', action: 'agree', subjectId: 'match-2' }]);
        await page.change({ agreed: ['ada', 'ben'] });
        expect(page.sent.at(-1)).toBe('one match-2 {"score":"5-5"}');
        expect(page.container.textContent).not.toContain('needs a new agreement');
    });
});

describe('the public view', () => {
    beforeEach(() => {
        page.subjectId = 'match-1';
        page.agreed = ['ada', 'ben'];
    });

    it('leaves the page once for each state, and again every three seconds, though React mounts the page twice', async () => {
        await page.show({ score: '1-0' });
        await page.show({ score: '2-0' });
        expect(page.sent).toEqual(['one match-1 {"score":"1-0"}', 'one match-1 {"score":"2-0"}']);
        await pass(3_000);
        expect(page.sent).toHaveLength(3);
    });

    it('and the reads behind it end with the page', async () => {
        await page.show();
        const { sent: { length }, readCount } = page;
        await page.change({});
        expect(page.readCount).toBe(readCount + 1);
        await page.close();
        await page.change({});
        await pass(30_000);
        expect([page.sent.length, page.readCount]).toEqual([length, readCount + 1]);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('goes to the room that the page is in now', async () => {
        await page.show({ score: '1-0' });
        await page.show({ room: { ...ROOM_ONE, groupId: 'two' }, score: '0-1' });
        const before = page.sent.length;
        await pass(9_000);
        expect(page.sent.slice(before - 1)).toEqual(Array(4).fill('two match-1 {"score":"0-1"}'));
        await page.press('Stop the viewing');
        expect(page.changes).toEqual([{ room: 'two', action: 'withdraw' }]);
    });
});

describe('the link', () => {
    beforeEach(async () => {
        page.subjectId = 'match-1';
        page.agreed = ['ada', 'ben'];
    });

    it('is copied, and can be selected when the browser refuses to copy', async () => {
        await page.show();
        const copied: string[] = [];
        vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(async (text) => void copied.push(text));
        await page.press('Copy link');
        expect(copied).toEqual([LINK]);
        expect(page.container.textContent).toContain('Link copied.');

        vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
        await page.press('Copy link');
        expect(page.text('alert')).toContain('Select it');
    });

    it('goes to the device’s share sheet where there is one, and a closed sheet is no error', async () => {
        await page.show();
        expect(page.button('Share link')).toBeUndefined();
        const shared: ShareData[] = [];
        let failure: Error | undefined;
        vi.stubGlobal('navigator', {
            onLine: true,
            share: async (shown: ShareData) => {
                shared.push(shown);
                if (failure) {
                    throw failure;
                }
            }
        });
        await page.show({ score: '1-0' });
        await page.press('Share link');
        failure = new DOMException('closed', 'AbortError');
        await page.press('Share link');
        expect(shared).toEqual([{ url: LINK }, { url: LINK }]);
        expect(page.text('alert')).toBeUndefined();
        failure = new DOMException('not now', 'NotAllowedError');
        await page.press('Share link');
        expect(page.text('alert')).toContain('Copy it instead');
    });
});
