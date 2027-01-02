import { ApiHttpError, hasApiErrorStatus } from '@shared-web/browser/api/http-error.ts';
import { logoutFromApi } from '@shared-web/browser/auth/session-http-api.ts';
import { toSignInFailure } from '@shared-web/browser/auth/to-sign-in-failure.ts';
import {
    DEFAULT_REALTIME_DATA_CHANNEL_LANE,
    rallar,
    type RallarRoomJoinPartialFailureError,
    type RallarRoomSession,
    type RallarStartOptions
} from '@shared-web/browser/rallar.ts';
import { toRoomEntryUrl } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { createDefaultRallarGameLanePresets } from '@shared-web/game/mod.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { catalogue } from './catalogue.ts';
import { isTableCreator, resolvePlayerCount } from './kept-table/kept-table.ts';
import { withdrawTurnAlerts } from './kept-table/turn-alerts/withdraw-turn-alerts.ts';
import { leavePrivateTable } from './private/leave-private-table.ts';
import { invitationBase, readInvitation } from './read-invitation.ts';
import { scope } from './table-participants.ts';

export interface Invitation {
    readonly link: string;
    readonly code: string;
}
export interface TableRoom {
    readonly game: typeof catalogue[number];
    readonly room: RallarRoomSession;
    readonly count: number;
    readonly creator: boolean;
    readonly resuming?: { readonly series: string; };
    readonly invitation?: Invitation;
    readonly temporary?: { readonly invitationSecret?: string; };
}

const start: RallarStartOptions = {
    connect: true,
    refreshRooms: true,
    dataChannelLanes: [DEFAULT_REALTIME_DATA_CHANNEL_LANE, ...createDefaultRallarGameLanePresets()]
};
let setup: Promise<void> | undefined;

export async function startAccount(signal: AbortSignal) {
    setup ??= rallar.setup({ ...scope, apiBaseUrl: location.origin, start }).then(() => {}).catch((error) => {
        // The stored login has ended, and the page is set up for another one.
        if (!hasApiErrorStatus(toError(error), 401)) {
            setup = undefined;
            throw error;
        }
    });
    await setup;
    signal.throwIfAborted();
    // An earlier lobby of this page disconnected to keep a game.
    if (rallar.session() && !rallar.isConnected()) {
        await rallar.start({ ...start, signal });
    }
    return rallar.session()?.username;
}

/** Left is a sign-in failure, in words for the player. */
export async function authenticate(
    form: FormData,
    register: boolean,
    signal: AbortSignal
): Promise<Either<Error, string>> {
    const username = String(form.get('username')).trim();
    const password = String(form.get('password'));
    const invitationCode = String(form.get('invitationCode') ?? '').trim();
    try {
        await (register
            ? rallar.auth.registerAndLogin({ username, password, displayName: username, invitationCode }, { signal })
            : rallar.auth.login({ username, password }, { signal }));
    }
    catch (error) {
        return Either.ofLeft(toSignInFailure(toError(error)));
    }
    const result = await rallar.start({ ...start, signal });
    if (!result.connected || !result.session) {
        throw new Error('Connection unavailable');
    }
    return Either.ofRight(result.session.username);
}

/** Ends the login on this device. Answers the one that the server still has to end. */
export async function endLogin(): Promise<AuthSession | undefined> {
    await withdrawTurnAlerts();
    const login = rallar.session();
    await rallar.auth.endLocalSession().catch((error) => {
        // A clean-up that failed leaves no login behind.
        if (rallar.session()) {
            throw error;
        }
    });
    return login;
}

/**
 * Takes no signal of the page: a request that was given up would leave the login in force at the server. A login that the
 * server no longer knows has ended already.
 */
export async function revokeLogin(authSession: AuthSession): Promise<void> {
    await logoutFromApi({ requestId: crypto.randomUUID(), authSession }).catch((error) => {
        if (!hasApiErrorStatus(toError(error), 401)) {
            throw error;
        }
    });
}

interface RoomOptions {
    readonly game: TableRoom['game'];
    readonly playerCount: number;
    readonly joinMode: 'code' | 'invite-only';
}

/**
 * Rejects at once when the player leaves. The request goes on without `signal`, because the server can have the room
 * already, and only its answer names the room. That room then closes, whatever the page opened meanwhile.
 */
export async function openRoom(options: RoomOptions, signal: AbortSignal): Promise<RallarRoomSession> {
    signal.throwIfAborted();
    const opened = Promise.withResolvers<RallarRoomSession>();
    signal.addEventListener('abort', () => opened.reject(signal.reason), { once: true });
    void createRoom(options).then(async (room) => {
        if (signal.aborted) {
            await rallar.rooms.archive(room.roomRef);
        }
        else {
            opened.resolve(room);
        }
    }).catch(opened.reject);
    return await opened.promise;
}

/** Leaves no room behind that the server created and the page could not enter. */
async function createRoom({ game, playerCount, joinMode }: RoomOptions): Promise<RallarRoomSession> {
    try {
        const created = await rallar.rooms.create({
            ...scope,
            displayName: game.name,
            metadata: { gameId: game.id, rulesVersion: game.version, playerCount },
            joinMode,
            directoryListing: 'unlisted',
            maxMembers: playerCount,
            maxSpectators: 0,
            maxSessionsPerMember: 1
        });
        return rallar.rooms.session(created.group);
    }
    catch (cause) {
        const error = toError(cause);
        if (isCreatedRoomFailure(error)) {
            await rallar.rooms.archive(error.joinedRoom.group);
        }
        throw error;
    }
}

function isCreatedRoomFailure(error: Error): error is RallarRoomJoinPartialFailureError {
    return error.name === 'RallarRoomJoinPartialFailureError';
}

export async function createTable(
    game: TableRoom['game'],
    signal: AbortSignal,
    playerCount = 2
): Promise<Either<string, TableRoom>> {
    const room = await openRoom({ game, playerCount, joinMode: 'code' }, signal);
    try {
        const code = await rallar.rooms.rotateJoinCode(room.roomRef, { signal });
        const link = toRoomEntryUrl(invitationBase().href, {
            intent: 'join',
            roomRef: room.roomRef,
            joinCode: null,
            participation: 'player'
        }).right;
        if (link) {
            const url = new URL(link);
            url.searchParams.set('game', game.id);
            return Either.ofRight({
                room,
                game,
                count: playerCount,
                creator: true,
                invitation: { link: url.href, code: code.joinCode }
            });
        }
    }
    catch (error) {
        await rallar.rooms.archive(room.roomRef);
        throw error;
    }
    await rallar.rooms.archive(room.roomRef);
    return Either.ofLeft('Cannot share this table.');
}

export async function joinTable(form: FormData, signal: AbortSignal): Promise<Either<string, TableRoom>> {
    const link = String(form.get('link')).trim();
    const destination = readInvitation(link);
    if (!destination) {
        return Either.ofLeft('Check the table link and try again.');
    }
    const { game } = destination;
    const { group } = await rallar.rooms.join({
        roomRef: destination.roomRef,
        joinCode: String(form.get('code')).trim(),
        participation: 'player',
        preserveCurrentMembership: true,
        signal
    });
    return admitPlayer(group, game);
}
export async function admitPlayer(
    group: GroupSnapshot['group'],
    game: TableRoom['game']
): Promise<Either<string, TableRoom>> {
    const room = rallar.rooms.session(group);
    const count = resolvePlayerCount(group, game);
    if (count === undefined) {
        await room.leave();
        return Either.ofLeft(
            group.metadata.gameId === game.id
                ? 'The rules have changed. Reload the page on both devices and create a new table.'
                : 'This table is for a different game. Use the original link from your friend.'
        );
    }
    return Either.ofRight({ room, game, count, creator: isTableCreator(group, rallar.session()?.clientId) });
}

export async function leaveTable(table: TableRoom, signal?: AbortSignal) {
    if (table.temporary) {
        await leavePrivateTable(table, signal);
    }
    else if (isOwner(table)) {
        await rallar.rooms.archive(table.room.roomRef, { signal });
    }
    else {
        await table.room.leave({ signal });
    }
}

/** The page forgets a room that it heard nothing of for a while, and then knows only who created the table. */
function isOwner({ room, creator }: TableRoom): boolean {
    const group = room.snapshot()?.group;
    return group ? isTableCreator(group, rallar.session()?.clientId) : creator;
}

export async function reconnectTable(room: RallarRoomSession, signal: AbortSignal) {
    const result = await rallar.start({ ...start, signal });
    if (!result.connected) {
        throw new Error('Cannot connect');
    }
    await rallar.rooms.enter({ roomRef: room.roomRef, presenceOnly: true, signal });
}

// The creator can close the Rallar room before ever connecting to the referee.
export function watchWaitingRoom(room: TableRoom['room'], end: () => void, disconnect: () => void) {
    const abort = new AbortController();
    const { signal } = abort;
    const stop = startRepeating({
        timers: createDefaultTimers(),
        firstRun: 'after-interval',
        intervalMs: 4000,
        async run() {
            try {
                await room.refresh({ signal });
                if (!signal.aborted && room.snapshot()?.group.status !== 'active') {
                    end();
                }
            }
            catch (error) {
                if (signal.aborted) {
                    return;
                }
                if (error instanceof ApiHttpError && [403, 404, 410].includes(error.status)) {
                    end();
                }
                else {
                    disconnect();
                }
            }
        }
    });
    return () => {
        stop();
        abort.abort();
    };
}
