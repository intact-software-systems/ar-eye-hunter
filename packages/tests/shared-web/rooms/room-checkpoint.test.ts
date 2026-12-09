import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { RallarAuthState } from '@shared-web/browser/session/rallar-auth-facade.ts';

import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { createRoomSnapshot, getRoomWorkflowMocks, resetRoomWorkflowTestRuntime } from './room-workflow-test-runtime.ts';

const room = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const groupPath = '/api/state/apps/app-1/workspaces/workspace-1/groups/room-1';
const save = { expectedDirectorEpoch: 2, expectedRevision: 1, value: { drawing: 'bridge', strokes: [1, 2] } };
const requestId = 'checkpoint-save-request-0001';

installFakeBroadcastChannelPerTest();

beforeEach(() => {
    resetRoomWorkflowTestRuntime();
    configureApiClient({ apiBaseUrl: '' });
});
afterEach(() => vi.unstubAllGlobals());

function snapshotResponse(groupId = room.groupId): Response {
    return Response.json(createRoomSnapshot(groupId, ['session-1']));
}

function conflictResponse(code: string): Response {
    return Response.json({
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code,
        status: 409,
        message: 'Conflict',
        issues: null,
        denial: null,
        retry: null
    }, { status: 409 });
}

it('saves through the scoped room update receipt and returns the next revision on replay', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
        expect(path).toBe(`${groupPath}/requests/${requestId}`);
        expect(init.method).toBe('PUT');
        expect(JSON.parse(String(init.body))).toEqual({
            roomCheckpoint: save,
            actorPrincipalId: 'principal-1',
            actorSessionId: 'session-1'
        });
        expect(new Headers(init.headers).get('authorization')).toBe('Bearer ' + getRoomWorkflowMocks().session.accessToken);
        return Promise.resolve(snapshotResponse());
    });
    const { rooms } = createRallarFacade();
    const saved = { revision: 2, value: save.value };
    await expect(rooms.saveCheckpoint({ room, save, requestId })).resolves.toEqual(saved);
    await expect(rooms.saveCheckpoint({ room, save, requestId })).resolves.toEqual(saved);
});

it.each(['room-director-changed', 'room-checkpoint-revision-conflict'])('exposes %s to the saving director', async (code) => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    vi.stubGlobal('fetch', () => Promise.resolve(conflictResponse(code)));
    await expect(createRallarFacade().rooms.saveCheckpoint({ room, save, requestId }))
        .rejects.toMatchObject({ status: 409, mutationFailure: { code } });
});

it('rejects an acknowledgement for another room', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    vi.stubGlobal('fetch', () => Promise.resolve(snapshotResponse('other')));
    await expect(createRallarFacade().rooms.saveCheckpoint({ room, save, requestId })).rejects.toThrow(/another room/i);
});

it('refuses a save that is not a JSON object before any request', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    vi.stubGlobal('fetch', () => Promise.reject(new Error('A refused save reached the network')));
    const { rooms } = createRallarFacade();
    await expect(rooms.saveCheckpoint({ room, save: { ...save, value: ['bridge'] as never }, requestId })).rejects.toThrow(/checkpoint/i);
});

it('reads the latest save with the captured credential and distinguishes a room never saved', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    let checkpoint: object | null = null;
    vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
        expect(path).toBe(`${groupPath}/checkpoint`);
        expect(init.method).toBe('GET');
        expect(new Headers(init.headers).get('authorization')).toBe('Bearer ' + getRoomWorkflowMocks().session.accessToken);
        return Promise.resolve(Response.json({ checkpoint }));
    });
    const { rooms } = createRallarFacade();
    await expect(rooms.readCheckpoint(room)).resolves.toBeNull();
    checkpoint = { revision: 3, value: { drawing: 'tower' } };
    await expect(rooms.readCheckpoint(room)).resolves.toEqual(checkpoint);
});

it('rejects a malformed checkpoint read', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ checkpoint: { revision: 0, value: {} } })));
    await expect(createRallarFacade().rooms.readCheckpoint(room)).rejects.toThrow(/revision/i);
});

it.each(
    [
        ['save', 401],
        ['save', 403],
        ['read', 401],
        ['read', 403]
    ] as const
)('ends the session on a %s answered %i only when the credential is refused', async (operation, status) => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('denied', { status })));
    const { auth, rooms } = createRallarFacade();
    const authStates: RallarAuthState[] = [];
    auth.onChange((state) => {
        authStates.push(state);
    });
    const attempt = operation === 'save' ? rooms.saveCheckpoint({ room, save, requestId }) : rooms.readCheckpoint(room);

    await expect(attempt).rejects.toMatchObject({ status });
    expect(authStates.filter((state) => state.reason === 'unauthorized')).toHaveLength(status === 401 ? 1 : 0);
    expect(authStates.at(-1)?.authenticated).toBe(status !== 401);
});
