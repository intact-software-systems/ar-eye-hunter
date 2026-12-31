import 'fake-indexeddb/auto';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';

import { enterEvening } from '../../../apps/rallar-game-night/src/evening.ts';

vi.mock('@shared-web/browser/rooms/events/guest-lobby.ts', () => ({
    joinGuestLobby: async ({ displayName }: { displayName: string; }) => displayName,
    startGuestEvent: async () => ({})
}));

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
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

it.each([
    { hearts: 'false', trivia: 'true', activities: ['checkers'], capacities: [2] },
    { hearts: 'true', trivia: 'false', activities: ['checkers', 'hearts'], capacities: [2, 4] },
    { hearts: 'true', trivia: 'true', activities: ['checkers', 'hearts', 'trivia'], capacities: [2, 4, 6] }
])('creates a six-person lobby with $activities', async ({ hearts, trivia, activities, capacities }) => {
    vi.stubEnv('VITE_GAME_NIGHT_HEARTS', hearts);
    vi.stubEnv('VITE_GAME_NIGHT_TRIVIA', trivia);
    let proposal;
    vi.stubGlobal('fetch', async (_url: string, request: RequestInit) => {
        proposal = JSON.parse(String(request.body));
        return new Response(null, { status: 400 });
    });
    await expect(enterEvening({ kind: 'host' }, 'Robin', new AbortController().signal)).rejects.toMatchObject({ status: 400 });
    expect(proposal).toMatchObject({ capacity: 6, courtActivities: activities, courtCapacities: capacities });
});
