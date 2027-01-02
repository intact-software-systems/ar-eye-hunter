import type { RallarMessage } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { createRoomViewSender, RallarRoomViewSender } from '@shared-web/browser/rooms/viewing/rallar-room-view-sender.ts';
import type { RallarRoomViewing } from '@shared-web/browser/rooms/viewing/rallar-room-viewing.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import type { RoomView } from '@shared/api/room-viewing/room-view.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createManualTimers, type ManualTimers } from '../../../shared/resilience/manual-timers.ts';
import { createActiveGroupPresenceSessionFixture, createGroupSnapshotFixture } from '../../authoritative-group-fixtures.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const PLAYERS = ['ada', 'ben', 'cy'];

interface Game {
    readonly score: string;
    readonly hand: string;
}

interface PageOptions {
    /** Null for the clocks and timers that an app's page gets. */
    readonly timers: ManualTimers | null;
    readonly sessionId?: string;
    /** What the page knows of the server's time. */
    readonly serverEpochMs?: number;
}

function toPublicView({ score }: Game) {
    if (score === 'broken') {
        throw new RangeError('secret');
    }
    return { score };
}

/** One player's page in a room whose other pages hear what it sends. */
class PlayerPage {
    readonly sent: string[] = [];
    readonly cancelled: string[] = [];
    readonly sender: RallarRoomViewSender<Game>;
    isAlive = true;
    private readonly sessionId: string;
    private readonly pages: PlayerPage[];
    private listener: (payload: RoomView, message: RallarMessage<RoomView>) => void = () => {};
    private agreement: object | null = { open: true, subjectId: 'match-1' };
    private agreementChanged: () => void = () => {};

    constructor(player: string, pages: PlayerPage[], { timers, sessionId = player, serverEpochMs }: PageOptions) {
        this.sessionId = sessionId;
        this.pages = pages;
        const input: RallarRoomViewSender.Input<Game> = {
            browser: {
                session: () => ({ clientId: player, username: player, sessionId, accessToken: 'token', expiresAtEpochMs: 1 }),
                deadlineAfter: () => serverEpochMs,
                messages: { room: () => this.toChannel() as never },
                rooms: { session: () => ({ snapshot: () => room }) }
            },
            room: ROOM,
            viewing: {
                getState: () => ({ view: this.agreement, busy: false, retryPending: false, error: null }) as never,
                onChange: (listener: Parameters<RallarRoomViewing['onChange']>[0]) => {
                    this.agreementChanged = () => listener(undefined as never);
                    return () => undefined;
                }
            },
            toView: toPublicView
        };
        this.sender = timers === null
            ? createRoomViewSender(input)
            : new RallarRoomViewSender({ ...input, timers, nowEpochMs: timers.nowMs });
    }

    decide(agreement: object | null): void {
        this.agreement = agreement;
        this.agreementChanged();
    }

    show(score: string, subjectId = 'match-1'): void {
        this.sender.show(subjectId, { score, hand: 'secret' });
    }

    private toChannel() {
        return {
            onWs: (listener: PlayerPage['listener']) => {
                this.listener = listener;
                return () => undefined;
            },
            send: async (view: RoomView) => {
                const text = JSON.stringify(view);
                if (this.isAlive) {
                    this.sent.push(text);
                    this.pages.filter((page) => page !== this).forEach((page) => page.hear(view, this.sessionId));
                }
                return { cancel: () => this.cancelled.push(text) };
            }
        };
    }

    private hear(payload: RoomView, senderId: string): void {
        const raw = { targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM } };
        this.listener(payload, { payload, senderId, raw } as never);
    }
}

let timers: ManualTimers;
let room: GroupSnapshot;
let pages: PlayerPage[];
let ada: PlayerPage, ben: PlayerPage, cy: PlayerPage;

beforeEach(() => {
    timers = createManualTimers(1_000_000);
    const snapshot = createGroupSnapshotFixture({ ...ROOM, sessionIds: PLAYERS });
    room = {
        ...snapshot,
        members: snapshot.members.map((member) =>
            ({ ...member, joined: { ...member.joined, atEpochMs: PLAYERS.indexOf(member.principalId) } }) as typeof member
        )
    };
    pages = [];
    pages.push(...PLAYERS.map((player) => new PlayerPage(player, pages, { timers })));
    [ada, ben, cy] = pages;
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const VIEW = (score: string) => `{"subjectId":"match-1","view":{"score":"${score}"}}`;
const showAll = (score: string) => pages.forEach((page) => page.show(score));

it('lets only the player who entered first send, and nothing but what the app made public', async () => {
    showAll('1-0');
    await timers.advance(2_000);
    expect(pages.map(({ sent }) => sent)).toEqual([[VIEW('1-0')], [], []]);
});

it('sends a change at once, no view twice, and a repetition every three seconds', async () => {
    ada.show('1-0');
    ada.show('1-0');
    ada.show('1-1');
    expect(ada.sent).toEqual([VIEW('1-0'), VIEW('1-1')]);
    await timers.advance(6_000);
    expect(ada.sent.slice(2)).toEqual([VIEW('1-1'), VIEW('1-1')]);
});

it('keeps its intervals when the clock of the device is set back', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    pages.length = 0;
    pages.push(...['ada', 'ben'].map((player) => new PlayerPage(player, pages, { timers: null })));
    [ada, ben] = pages;
    showAll('1-0');
    vi.setSystemTime(Date.now() - 60_000);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(ada.sent).toHaveLength(2);
    ada.isAlive = false;
    await vi.advanceTimersByTimeAsync(8_000);
    expect(ben.sent).not.toEqual([]);
    pages.forEach(({ sender }) => sender.stop());
});

it.each([['behind', -60_000], ['ahead', 5 * 60 * 60_000]])('sends for a guest whose device has its clock %s', async (_, offsetMs) => {
    const serverEpochMs = Date.UTC(2027, 0, 2);
    vi.useFakeTimers({ now: serverEpochMs + offsetMs });
    const guestLease = { admittedAtEpochMs: serverEpochMs - 1_000, expiresAtEpochMs: serverEpochMs - 1_000 + ROOM_GUEST_LIFETIME_MS };
    room = { ...room, members: room.members.map((member) => ({ ...member, guestLease }) as typeof member) };
    const guest = new PlayerPage('ada', [], { timers: null, serverEpochMs });
    guest.show('1-0');
    guest.sender.stop();
    expect(guest.sent).toEqual([VIEW('1-0')]);
});

it('goes on with the next state when one cannot be shown, and says so once without what the state holds', async () => {
    const errorLog: object[] = [];
    vi.spyOn(console, 'error').mockImplementation((...line) => void errorLog.push(line));
    ada.show('broken');
    await timers.advance(3_000);
    ada.show('broken');
    expect(ada.sent).toEqual([]);
    ada.show('1-0');
    expect(ada.sent).toEqual([VIEW('1-0')]);
    expect(errorLog).toEqual([['A public view is not shown, because it could not be made:', { name: 'RangeError' }]]);
});

describe('when a player has the game open on two devices', () => {
    beforeEach(() => {
        room = {
            ...room,
            activeSessions: [
                createActiveGroupPresenceSessionFixture({ ...ROOM, principalId: 'ada', sessionId: 'ada-phone' }),
                ...room.activeSessions
            ]
        };
        pages.push(new PlayerPage('ada', pages, { timers, sessionId: 'ada-phone' }));
    });

    it('one of them sends', async () => {
        showAll('1-0');
        await timers.advance(6_000);
        expect(pages.map(({ sent }) => sent.length)).toEqual([3, 0, 0, 0]);
    });

    it('the other one takes over when the first is silent', async () => {
        showAll('1-0');
        ada.isAlive = false;
        await timers.advance(8_000);
        expect(pages.map(({ sent }) => sent.length > 0)).toEqual([true, false, false, true]);
    });
});

describe('when the first player’s page is silent', () => {
    it('the next one takes over within eight seconds and stops when the first one is heard again', async () => {
        showAll('1-0');
        ada.isAlive = false;
        await timers.advance(8_000);
        expect([ben.sent.length > 0, cy.sent]).toEqual([true, []]);

        ada.isAlive = true;
        await timers.advance(3_000);
        const count = ben.sent.length;
        ben.show('2-0');
        await timers.advance(5_000);
        expect(ben.sent).toHaveLength(count);
    });

    it('the third one waits for the second, and takes over from both', async () => {
        showAll('1-0');
        ada.isAlive = ben.isAlive = false;
        await timers.advance(13_000);
        expect(cy.sent).toEqual([]);
        await timers.advance(2_000);
        expect(cy.sent).toEqual([VIEW('1-0')]);
    });

    it('and that player left, the next one sends at once', async () => {
        showAll('1-0');
        room = {
            ...room,
            activeSessions: room.activeSessions.filter(({ principalId }) => principalId !== 'ada')
        };
        await timers.advance(1_000);
        expect(ben.sent).toEqual([VIEW('1-0')]);
    });
});

describe('sends nothing', () => {
    it.each([
        ['nothing is known of the agreement', null],
        ['the viewing is not open', { open: false, subjectId: 'match-1' }],
        ['the players agreed to show something else', { open: true, subjectId: 'match-2' }]
    ])('while %s', async (_, agreement) => {
        ada.decide(agreement);
        ada.show('1-0');
        await timers.advance(10_000);
        expect(ada.sent).toEqual([]);
        ada.decide({ open: true, subjectId: 'match-1' });
        expect(ada.sent).toEqual([VIEW('1-0')]);
    });

    it('once the viewing closes, and takes back what has not left the page', async () => {
        ada.show('1-0');
        await vi.waitFor(() => expect(ada.sent).toHaveLength(1));
        await Promise.resolve();
        ada.decide({ open: false, subjectId: 'match-1' });
        ada.show('2-0');
        await timers.advance(10_000);
        expect(ada.sent).toEqual([VIEW('1-0')]);
        expect(ada.cancelled).toEqual([VIEW('1-0')]);
    });

    it('once the page stopped it', async () => {
        ada.show('1-0');
        ada.sender.stop();
        await timers.advance(10_000);
        expect(ada.sent).toEqual([VIEW('1-0')]);
    });
});
