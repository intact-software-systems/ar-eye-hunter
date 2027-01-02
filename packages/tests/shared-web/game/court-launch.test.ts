import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';

import { readCourtLaunch } from '@shared-web/browser/rooms/events/court-launch.ts';
import { enterTemporaryGame, readTemporaryGameCourt } from '@shared-web/game/temporary-game-seat.ts';

const browser = vi.hoisted(() => ({ join: vi.fn(), guest: undefined as string | undefined }));
vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        setup: async () => {},
        auth: {
            activateGuest: ({ access }: { access: { sessionId: string; }; }) => {
                browser.guest = access.sessionId;
            }
        },
        rooms: { join: browser.join },
        start: async () => ({ connected: true, session: { sessionId: 'seat' } })
    }
}));
const scope = { applicationId: 'rallar-cards', workspaceId: 'default' };
const lobby = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'night' };
const code = 'a'.repeat(64);
const entry = { kind: 'court', code, lobby } as const;
const room = { ...scope, groupId: 'assigned' };
const signal = new AbortController().signal;
const matchId = 'occurrence';
const returnUrl = 'https://table.example/#returnCourt=night';
const origin = 'https://cards.example';
const access = { clientId: 'guest', sessionId: 'seat', accessToken: 'destination-only', issuedAtEpochMs: 1, expiresAtEpochMs: 14400001 };
const reply = { access, origin, room, matchId, returnUrl };

afterEach(() => {
    vi.unstubAllGlobals();
    browser.guest = undefined;
    vi.clearAllMocks();
});

it('removes the handoff fragment before exchange and ignores public landing queries', () => {
    const url = new URL(origin + '/?code=' + code + '&returnUrl=https://foreign.example');
    vi.stubGlobal('history', {
        replaceState(_state: null, _title: string, path: string) {
            url.href = new URL(path, url).href;
        }
    });
    vi.stubGlobal('location', url);
    expect(readCourtLaunch()).toBeUndefined();
    expect(readTemporaryGameCourt()).toBeUndefined();
    url.hash = 'rallar-court?' + new URLSearchParams({ ...lobby, code });
    expect(readTemporaryGameCourt()).toEqual(entry);
    expect(url.href).toBe(origin + '/');
    url.hash = 'rallar-court?' + new URLSearchParams({ ...lobby, code, extra: 'value' });
    expect(readTemporaryGameCourt()).toBeNull();
    expect(url.href).toBe(origin + '/');
});

it('retries a lost exchange with the same proof then restores the destination without a second redemption', async () => {
    vi.stubGlobal('location', new URL(origin));
    let proof: BodyInit | null | undefined;
    let restored = false;
    let repeatedRedemption = false;
    vi.stubGlobal('fetch', async (_url: string, options: RequestInit) => {
        if (restored) {
            repeatedRedemption = true;
        }
        expect(new Headers(options.headers).has('authorization')).toBe(false);
        expect(options.body).toBeTypeOf('string');
        if (!proof) {
            proof = options.body;
            throw new Error('Lost response');
        }
        expect(options.body).toBe(proof);
        return Response.json(reply);
    });
    const destination = { room, activity: 'hearts', lobby, matchId, returnUrl };
    browser.join.mockResolvedValue({ group: { ...room, eventRoom: { destination } }, members: [{ status: 'active', principalId: 'guest', role: 'member' }] });
    await expect(enterTemporaryGame(scope, entry, signal)).rejects.toThrow('Lost response');
    const seat = await enterTemporaryGame(scope, entry, signal);
    expect(seat).toMatchObject({ roomRef: room, sessionId: 'seat', court: { activity: 'hearts', matchId, returnUrl } });
    expect(browser.guest).toBe(seat.sessionId);
    restored = true;
    expect(await enterTemporaryGame(scope, { kind: 'return', roomRef: room }, signal)).toEqual(seat);
    expect(repeatedRedemption).toBe(false);
});

it('rejects an exchange for another application before activating the guest', async () => {
    vi.stubGlobal('location', new URL(origin));
    vi.stubGlobal('fetch', async () => Response.json({ ...reply, room: lobby }));
    await expect(enterTemporaryGame(scope, entry, signal)).rejects.toThrow('another game');
    expect(browser.guest).toBeUndefined();
});

it('refuses a previous occurrence even when the room is unchanged', async () => {
    vi.stubGlobal('location', new URL(origin));
    vi.stubGlobal('fetch', async () => Response.json(reply));
    browser.join.mockResolvedValue({
        group: { ...room, eventRoom: { destination: { room, lobby, matchId: 'rotated', returnUrl } } },
        members: [{ principalId: 'guest', status: 'active', role: 'member' }]
    });
    await expect(enterTemporaryGame(scope, entry, signal)).rejects.toThrow('no longer assigned');
});

it('rejects an unbound return route before activating the destination guest', async () => {
    vi.stubGlobal('location', new URL(origin));
    for (const url of ['https://table.example/#returnCourt=other', 'https://table.example/?secret=1#returnCourt=night', 'javascript:alert(1)']) {
        vi.stubGlobal('fetch', async () => Response.json({ ...reply, returnUrl: url }));
        await expect(enterTemporaryGame(scope, entry, signal)).rejects.toThrow('Invalid return destination');
    }
    expect(browser.guest).toBeUndefined();
});
