import 'fake-indexeddb/auto';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';

import { enterEvening } from '../../../apps/rallar-game-night/src/evening.ts';
import { replayedGames } from '../../../apps/rallar-table/fixtures/event-games.ts';

vi.mock('@shared-web/browser/rooms/events/guest-lobby.ts', () => ({
    joinGuestLobby: async ({ displayName }: { displayName: string; }) => displayName,
    startGuestEvent: async () => ({})
}));

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('recovers a verified invitation after a failed night write without accepting a replacement identity', async () => {
    const roomRef = { applicationId: 'rallar-game-night', workspaceId: 'default', groupId: 'lobby' };
    const invitation = { roomRef, kind: 'join', secret: 'ab'.repeat(32) } as const;
    const entry = { kind: 'join', invitation } as const;
    const signal = new AbortController().signal;
    vi.stubGlobal('history', { replaceState() {} });
    vi.stubGlobal('location', { pathname: '/' });
    vi.stubGlobal('fetch', async (_url: string, request: RequestInit) => {
        const proof = JSON.parse(String(request.body));
        if (proof.invitationSecret !== invitation.secret || proof.displayName !== 'Robin') {
            return new Response(null, { status: 403 });
        }
        return Response.json({
            clientId: 'guest',
            sessionId: 'session',
            accessToken: 'access',
            issuedAtEpochMs: 1,
            expiresAtEpochMs: 14_400_001
        });
    });
    const write = browserCredentialStore.write;
    const failure = vi.spyOn(browserCredentialStore, 'write').mockImplementation(async (key, value) => {
        if (key.endsWith('.night')) {
            throw new Error('Storage full');
        }
        await write(key, value);
    });

    await expect(enterEvening(entry, 'Robin', signal)).rejects.toThrow('Storage full');
    failure.mockRestore();
    await expect(enterEvening({ kind: 'return', lobby: roomRef }, '', signal)).resolves.toBeUndefined();
    const replacement = { ...entry, invitation: { ...invitation, secret: 'cd'.repeat(32) } };
    await expect(enterEvening(replacement, 'Taylor', signal)).rejects.toMatchObject({ status: 403 });

    const verified = { displayName: 'Robin', invitationSecret: invitation.secret };
    await expect(enterEvening(entry, 'Robin', signal)).resolves.toMatchObject(verified);
    await expect(enterEvening(replacement, 'Taylor', signal)).resolves.toMatchObject(verified);
});

it.each(replayedGames)('creates a six-person lobby with %s, Hearts and Trivia', async (game) => {
    let proposal;
    vi.stubGlobal('fetch', async (_url: string, request: RequestInit) => {
        proposal = JSON.parse(String(request.body));
        return new Response(null, { status: 400 });
    });
    await expect(enterEvening({ kind: 'host', game }, 'Robin', new AbortController().signal)).rejects.toMatchObject({ status: 400 });
    expect(proposal).toMatchObject({ capacity: 6, courtActivities: [game, 'hearts', 'trivia'], courtCapacities: [2, 4, 6] });
});

it('asks for the pending game before replaying a lost host request and preserves its request ID', async () => {
    const signal = new AbortController().signal;
    const original = { kind: 'host', game: 'chess' } as const;
    const sent: { url: string; game: string; }[] = [];
    vi.stubGlobal('fetch', async (url: string, request: RequestInit) => {
        const { courtActivities } = JSON.parse(String(request.body));
        sent.push({ url, game: courtActivities[0] });
        if (sent.length === 1) {
            throw new Error('Response lost');
        }
        return new Response(null, { status: 400 });
    });

    await expect(enterEvening(original, 'Robin', signal)).rejects.toThrow();
    expect(sent.map(({ game }) => game)).toEqual(['chess']);
    await expect(enterEvening({ kind: 'host', game: 'reversi' }, 'Robin', signal))
        .resolves.toEqual({ kind: 'pending', game: 'chess' });
    expect(sent.map(({ game }) => game)).toEqual(['chess']);
    await expect(enterEvening(original, 'Robin', signal)).rejects.toMatchObject({ status: 400 });
    expect(sent).toEqual([sent[0], sent[0]]);
});

it('replaces a saved host request for a game that is no longer offered', async () => {
    const signal = new AbortController().signal;
    const sent: { url: string; game: string; }[] = [];
    vi.stubGlobal('fetch', async (url: string, request: RequestInit) => {
        sent.push({ url, game: JSON.parse(String(request.body)).courtActivities[0] });
        throw new Error('Response lost');
    });
    const readOrCreate = vi.spyOn(browserCredentialStore, 'readOrCreate');
    await expect(enterEvening({ kind: 'host', game: 'chess' }, 'Robin', signal)).rejects.toThrow();
    const key = readOrCreate.mock.calls[0][0];
    const saved = await browserCredentialStore.read(key);
    await browserCredentialStore.write(key, saved!.replace('"chess"', '"battleship"'));

    const hex = { kind: 'host', game: 'hex' } as const;
    await expect(enterEvening(hex, 'Robin', signal)).rejects.toThrow();
    await expect(enterEvening(hex, 'Robin', signal)).rejects.toThrow();
    expect(sent.map(({ game }) => game)).toEqual(['chess', 'hex', 'hex']);
    expect(sent[1].url).not.toBe(sent[0].url);
    expect(sent[2].url).toBe(sent[1].url);
});
