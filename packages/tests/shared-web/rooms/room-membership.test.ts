import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';
import type { RallarAuthState } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupJoinCodeResponse } from '@shared/api/state-types.ts';
import { getAllGroupStateSnapshots } from '@shared/repository/group-state-snapshots-repository.ts';

import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { createRoomSnapshot, getRoomWorkflowMocks, resetRoomWorkflowTestRuntime } from './room-workflow-test-runtime.ts';

interface HttpRequest {
    readonly url: string;
    readonly method: string;
    readonly body: object;
}

const runtime = getRoomWorkflowMocks();
const scope = { applicationId: 'app-1', workspaceId: 'workspace-1' };
const roomRef = { ...scope, groupId: 'private-room' };
const requests: HttpRequest[] = [];

type MembershipOperation = 'invite' | 'revoke' | 'rotate';
type StoredReplacement = 'the same account\'s newer session' | 'another account\'s session';

const membershipOperations: readonly MembershipOperation[] = ['invite', 'revoke', 'rotate'];
const storedReplacements: readonly StoredReplacement[] = ['the same account\'s newer session', 'another account\'s session'];
const interruptedOperations = membershipOperations.flatMap((operation) => storedReplacements.map((replacement) => ({ operation, replacement })));

installFakeBroadcastChannelPerTest();

describe('private room membership through the browser facade', () => {
    beforeEach(async () => {
        resetRoomWorkflowTestRuntime();
        configureApiClient({ apiBaseUrl: '' });
        requests.length = 0;
        const actual = await vi.importActual<typeof import('@shared-web/browser/rooms/room-membership-group-state-workflows.ts')>(
            '@shared-web/browser/rooms/room-membership-group-state-workflows.ts'
        );
        runtime.createStateGroupInvite.mockImplementation(actual.createStateGroupInvite);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('creates and revokes an account invitation through the exact scoped endpoints', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const snapshot = createRoomSnapshot('private-room', ['session-1']);
        respond(() => json(snapshot));
        const facade = createRallarFacade();

        await facade.rooms.invite(roomRef, 'invited-person', { invitationExpiresAtEpochMs: 99_000 });
        await expect(facade.rooms.revokeInvite(roomRef, 'invited-person', { reason: 'Changed plans' })).resolves.toEqual(snapshot);

        expect(requests.map((request) => request.url)).toEqual([
            expect.stringMatching(/\/apps\/app-1\/workspaces\/workspace-1\/groups\/private-room\/invites\/invited-person\/requests\//),
            expect.stringMatching(/\/apps\/app-1\/workspaces\/workspace-1\/groups\/private-room\/invites\/invited-person\/revoke\/requests\//)
        ]);
        expect(requests[0].body).toMatchObject({ invitationExpiresAtEpochMs: 99_000 });
        expect(requests[1]).toMatchObject({ method: 'POST', body: { reason: 'Changed plans', actorPrincipalId: 'principal-1', actorSessionId: 'session-1' } });
        expect(facade.rooms.state().rooms.find((room) => room.roomId === 'private-room')?.snapshot).toEqual(snapshot);
    });

    it('returns the generated code and authoritative expiry while accepting its snapshot', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const result: GroupJoinCodeResponse = { joinCode: 'NEW-CODE', expiresAtEpochMs: 99_000, snapshot: createRoomSnapshot('private-room', ['session-1']) };
        respond(() => json(result));
        const facade = createRallarFacade();

        await expect(facade.rooms.rotateJoinCode(roomRef)).resolves.toEqual(result);

        expect(requests[0].url).toMatch(/\/apps\/app-1\/workspaces\/workspace-1\/groups\/private-room\/join-code\/rotate\/requests\//);
        expect(requests[0].body).toEqual({ actorPrincipalId: 'principal-1', actorSessionId: 'session-1' });
        expect(facade.rooms.state().rooms.find((room) => room.roomId === 'private-room')?.snapshot).toEqual(result.snapshot);
    });

    it('preserves one idempotency key and the requested code and expiry across a retry', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const result: GroupJoinCodeResponse = { joinCode: 'CHOSEN', expiresAtEpochMs: 99_000, snapshot: createRoomSnapshot('private-room', []) };
        respond(() => requests.length === 1 ? new Response('unavailable', { status: 503 }) : json(result));

        await expect(createRallarFacade().rooms.rotateJoinCode(roomRef, { joinCode: 'CHOSEN', expiresAtEpochMs: 99_000, maxAttempts: 2 })).resolves.toEqual(
            result
        );

        expect(requests).toHaveLength(2);
        expect(requests[0]).toEqual(requests[1]);
        expect(requests[0].body).toMatchObject({ joinCode: 'CHOSEN', expiresAtEpochMs: 99_000 });
    });

    it.each(interruptedOperations)(
        'does not publish an obsolete account result from $operation when $replacement is stored',
        async ({ operation, replacement }) => {
            const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
            const snapshot = createRoomSnapshot('private-room', ['session-1']);
            respond(() => {
                runtime.readSession.mockReturnValue(toStoredReplacement(replacement));
                return json(operation === 'rotate' ? { joinCode: 'OBSOLETE', expiresAtEpochMs: 99_000, snapshot } : snapshot);
            });
            const facade = createRallarFacade();
            const authStates = observeAuthChanges(facade);

            // The same account's newer session is followed, so the room fence ends the operation of the earlier one;
            // another account's session stops the tab, which reads no session from then on (D1135).
            await expect(startOperation(facade, operation)).rejects.toMatchObject(
                replacement === 'the same account\'s newer session' ? { name: 'AbortError' } : { message: 'Rallar requires an auth session.' }
            );

            expect(getAllGroupStateSnapshots().some((cached) => cached.group.groupId === 'private-room')).toBe(false);
            expect(facade.rooms.state().rooms.some((room) => room.roomId === 'private-room')).toBe(false);
            expect(requests).toHaveLength(1);
            expect(authStates).toEqual(toExpectedAuthChanges(replacement));
        }
    );

    it('preserves a denied rotation as a failure without producing a replacement code', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        respond(() => new Response('denied', { status: 403 }));

        await expect(createRallarFacade().rooms.rotateJoinCode(roomRef, { maxAttempts: 3 })).rejects.toMatchObject({ status: 403 });

        expect(requests).toHaveLength(1);
    });

    it.each(interruptedOperations)(
        'stops retrying $operation if the initiating account is replaced by $replacement',
        async ({ operation, replacement }) => {
            const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
            respond(() => {
                runtime.readSession.mockReturnValue(toStoredReplacement(replacement));
                return new Response('unavailable', { status: 503 });
            });
            const facade = createRallarFacade();
            const authStates = observeAuthChanges(facade);

            // A stopped tab disconnects, which cancels the operation before its next attempt (D1135).
            await expect(startOperation(facade, operation, { maxAttempts: 3 })).rejects.toMatchObject({
                name: replacement === 'the same account\'s newer session' ? 'AbortError' : 'CommandCancelledError'
            });

            expect(requests).toHaveLength(1);
            expect(authStates).toEqual(toExpectedAuthChanges(replacement));
        }
    );
});

/** The session another tab stores while the operation's request is in flight. */
function toStoredReplacement(replacement: StoredReplacement): AuthSession {
    return replacement === 'the same account\'s newer session'
        ? { ...runtime.session, sessionId: 'other-session' }
        : { ...runtime.session, clientId: 'other-principal', sessionId: 'other-session' };
}

/** A follow is quiet; a stop tells the app once that the tab's session was replaced. */
function toExpectedAuthChanges(replacement: StoredReplacement): readonly RallarAuthState[] {
    return replacement === 'the same account\'s newer session' ? [] : [{ authenticated: false, reason: 'replaced', session: undefined }];
}

function observeAuthChanges(facade: RallarFacade): readonly RallarAuthState[] {
    const authStates: RallarAuthState[] = [];
    facade.auth.onChange((authState) => {
        authStates.push(authState);
    }, { emitCurrent: false });
    return authStates;
}

function startOperation(facade: RallarFacade, operation: MembershipOperation, options: { readonly maxAttempts?: number; } = {}): Promise<object> {
    return operation === 'rotate'
        ? facade.rooms.rotateJoinCode(roomRef, options)
        : operation === 'revoke'
        ? facade.rooms.revokeInvite(roomRef, 'invited-person', options)
        : facade.rooms.invite(roomRef, 'invited-person', options);
}

function respond(handler: (request: HttpRequest) => Response): void {
    vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
        const request: HttpRequest = { url: String(url), method: init?.method ?? 'GET', body: JSON.parse(String(init?.body ?? '{}')) };
        requests.push(request);
        return handler(request);
    });
}

function json(value: object): Response {
    return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
}
