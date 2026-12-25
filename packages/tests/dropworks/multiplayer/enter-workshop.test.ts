// @vitest-environment happy-dom
import '../../setup-browser-indexeddb.ts';

import { locks } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RallarAuthState } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import type { RoomGuestAccess, RoomGuestRedemption } from '@shared/api/room-guests/invitation.ts';

import { enterWorkshop } from '../../../../apps/dropworks/src/multiplayer/enter-workshop.ts';

// happy-dom's navigator has no Web Locks, which keep a workshop open in one tab only.
Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });

const listeners = new Set<(state: RallarAuthState) => void>();
const mocks = vi.hoisted(() => ({
    activateGuest: vi.fn(),
    setup: vi.fn(),
    redeem: vi.fn()
}));

vi.mock(import('@shared-web/browser/rallar.ts'), () => ({
    rallar: {
        auth: {
            activateGuest: mocks.activateGuest,
            onChange: (listener: (state: RallarAuthState) => void) => {
                listeners.add(listener);
                return () => listeners.delete(listener);
            }
        },
        setup: mocks.setup,
        rooms: { join: async () => ({}), session: (roomRef: object) => ({ roomRef, snapshot: () => ({}) }) }
    } as never
}));
vi.mock(import('@shared-web/browser/rooms/entry/redeem-guest-invitation.ts'), async (importOriginal) => ({
    ...await importOriginal(),
    redeemRoomGuestInvitation: mocks.redeem
}));

let seats = 0;
function createAccess(): RoomGuestAccess {
    seats += 1;
    const issuedAtEpochMs = Date.now();
    return {
        clientId: `guest-${seats}`,
        sessionId: `session-${seats}`,
        accessToken: `token-${seats}`,
        issuedAtEpochMs,
        expiresAtEpochMs: issuedAtEpochMs + ROOM_GUEST_LIFETIME_MS
    };
}

/** The platform ends the guest session and tells the page why. */
function endSession(reason: 'expired' | 'logout'): void {
    for (const listener of listeners) {
        listener({ authenticated: false, reason, session: undefined });
    }
}

/** The server refuses the seat of the next connect, and the platform ends its session. */
function refuseSeat(): void {
    mocks.setup.mockImplementationOnce(async () => {
        endSession('expired');
        throw new Error('Refused');
    });
}

let page: AbortController;
let room: string;
/** The invitations the page spent, in order. */
let redeemed: string[];

/** Opens the invitation link as a page load does, and answers the seat it took. */
async function openInvitation(invite: string): Promise<string | undefined> {
    page.abort();
    await vi.waitFor(async () => expect((await navigator.locks.query()).held).toEqual([]));
    page = new AbortController();
    const entered = await enterWorkshop(new URLSearchParams({ room, invite }), page.signal);
    return entered.right?.own;
}

beforeEach(() => {
    page = new AbortController();
    room = `workshop-${crypto.randomUUID()}`;
    redeemed = [];
    mocks.redeem.mockImplementation(async (_room: GroupRef, { invitationSecret }: RoomGuestRedemption) => {
        redeemed.push(invitationSecret);
        return createAccess();
    });
    mocks.setup.mockResolvedValue(undefined);
    mocks.activateGuest.mockImplementation(async (input: { access: RoomGuestAccess; username: string; room: AuthSession['guestRoom']; }) => {
        const session: AuthSession = { ...input.access, username: input.username, guestRoom: input.room };
        for (const listener of listeners) {
            listener({ authenticated: true, reason: 'login', session });
        }
        return session;
    });
});

afterEach(() => {
    page.abort();
    listeners.clear();
    vi.resetAllMocks();
});

describe('a guest who is told that the seat has ended takes a new one with a fresh invitation to the same workshop', () => {
    it('when it ended during the visit', async () => {
        const first = await openInvitation('first');
        endSession('expired');
        await vi.waitFor(async () => expect(await openInvitation('fresh')).not.toBe(first));
    });

    it('in the same entry, when the workshop refuses the stored seat', async () => {
        const first = await openInvitation('first');
        refuseSeat();
        const second = await openInvitation('fresh');
        expect(second).toBeDefined();
        expect(second).not.toBe(first);
        expect(redeemed).toEqual(['first', 'fresh']);
        expect(await openInvitation('fresh')).toBe(second);
    });

    it('and is told of the refusal when the link carries no invitation', async () => {
        await openInvitation('first');
        refuseSeat();
        await expect(openInvitation('')).rejects.toThrow('Refused');
    });
});

it('keeps the seat and the fresh invitation when the connection fails', async () => {
    const first = await openInvitation('first');
    mocks.setup.mockRejectedValueOnce(new TypeError('No network'));
    await expect(openInvitation('fresh')).rejects.toThrow('No network');
    expect(await openInvitation('fresh')).toBe(first);
    expect(redeemed).toEqual(['first']);
});

it('keeps the seat for a reload, and after a connection that failed', async () => {
    const first = await openInvitation('first');
    mocks.setup.mockRejectedValueOnce(new TypeError('No network'));
    await expect(openInvitation('first')).rejects.toThrow('No network');
    expect(await openInvitation('first')).toBe(first);
});
