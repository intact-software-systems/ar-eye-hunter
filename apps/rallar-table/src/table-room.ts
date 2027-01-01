import { ApiHttpError, hasApiDenialCode, hasApiErrorStatus } from '@shared-web/browser/api/http-error.ts';
import { toSignInFailure } from '@shared-web/browser/auth/to-sign-in-failure.ts';
import {
    DEFAULT_REALTIME_DATA_CHANNEL_LANE,
    rallar,
    type RallarRoomSession,
    type RallarStartOptions
} from '@shared-web/browser/rallar.ts';
import { toRoomEntryUrl } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { createDefaultRallarGameLanePresets } from '@shared-web/game/mod.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { catalogue } from './catalogue.ts';
import { gameNightNavigation, type FriendVisit } from './game-night/game-night-navigation.ts';
import { forgetRoomVisit } from './game-night/game-night-visits.ts';
import { resolveJoinedTable, resolvePlayerCount } from './kept-table/kept-table.ts';
import { leavePrivateTable } from './private/leave-private-table.ts';
import { openPrivateTable } from './private/open-private-table.ts';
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
        setup = undefined;
        throw error;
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

export async function logout(signal: AbortSignal) {
    await rallar.auth.logout({ signal });
}

interface RoomOptions {
    readonly game: TableRoom['game'];
    readonly signal: AbortSignal;
    readonly playerCount: number;
    readonly joinMode: 'code' | 'invite-only';
}
export async function openRoom({ game, signal, playerCount, joinMode }: RoomOptions) {
    const created = await rallar.rooms.create({
        ...scope,
        displayName: game.name,
        metadata: { gameId: game.id, rulesVersion: game.version, playerCount },
        joinMode,
        directoryListing: 'unlisted',
        maxMembers: playerCount,
        maxSpectators: 0,
        maxSessionsPerMember: 1,
        signal
    });
    return rallar.rooms.session(created.group);
}
export async function createTable(
    game: TableRoom['game'],
    signal: AbortSignal,
    playerCount = 2
): Promise<Either<string, TableRoom>> {
    const room = await openRoom({ game, signal, playerCount, joinMode: 'code' });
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
    return Either.ofRight({ room, game, count, creator: false });
}

export async function leaveTable(table: TableRoom) {
    if (table.temporary) {
        await leavePrivateTable(table);
    }
    else if (isOwner(table)) {
        await rallar.rooms.archive(table.room.roomRef);
    }
    else {
        await table.room.leave();
    }
}

/** The page forgets a room that it heard nothing of for a while, and then knows only who created the table. */
function isOwner({ room, creator }: TableRoom): boolean {
    const owner = room.snapshot()?.group.ownerPrincipalId;
    return owner === undefined ? creator : owner === rallar.session()?.clientId;
}

/** Left says why there is no way back to the table now, in words for the player. A table that is gone is forgotten. */
export async function resumeTable(visit: FriendVisit, signal: AbortSignal): Promise<Either<string, TableRoom>> {
    try {
        return (visit.privateSeat
            ? await resumePrivateTable(visit, signal)
            : await resumeAccountTable(visit, signal)) ??
            await forgetTable(visit);
    }
    catch (cause) {
        const error = toError(cause);
        if (signal.aborted) {
            // The player left while the page entered the room. Nobody holds the table yet, so the connection ends here.
            await rallar.disconnect();
            throw error;
        }
        if (hasApiDenialCode(error, 'member-session-limit-reached')) {
            return Either.ofLeft('This game is open on another device. Close it there, or try again in two minutes.');
        }
        // A guest whose room is closed is no longer signed in.
        const statuses = visit.privateSeat ? [401, ...goneStatuses] : goneStatuses;
        if (statuses.some((status) => hasApiErrorStatus(error, status))) {
            return await forgetTable(visit);
        }
        throw error;
    }
}

async function forgetTable({ groupId, privateSeat }: FriendVisit): Promise<Either<string, TableRoom>> {
    gameNightNavigation.rememberFriendTable(undefined);
    if (privateSeat) {
        await forgetRoomVisit('friend-table', groupId);
    }
    return Either.ofLeft('Cannot resume this table. It was ended, or its time is over.');
}

const goneStatuses = [403, 404, 410];

async function resumePrivateTable({ groupId, privateSeat, series }: FriendVisit, signal: AbortSignal) {
    const roomRef = { ...scope, groupId };
    if (!await new GuestEventTransfer(roomRef).savedAccess()) {
        return;
    }
    const opened = await openPrivateTable({ kind: 'return', roomRef }, signal);
    return opened.right && privateSeat === 'playing'
        ? Either.ofRight<string, TableRoom>({ ...opened.right, resuming: { series } })
        : opened;
}

async function resumeAccountTable({ groupId, principalId, series }: FriendVisit, signal: AbortSignal) {
    const session = rallar.session();
    if (!session) {
        return Either.ofLeft<string, TableRoom>('Sign in to continue at this table.');
    }
    if (!principalId || session.clientId !== principalId) {
        return;
    }
    const roomRef = { ...scope, groupId };
    const room = rallar.rooms.session(roomRef);
    await room.refresh({ signal });
    const snapshot = room.snapshot();
    const table = snapshot && resolveJoinedTable(snapshot, principalId);
    if (!table) {
        return;
    }
    await rallar.rooms.enter({ roomRef, presenceOnly: true, leaveCurrent: false, signal });
    return Either.ofRight<string, TableRoom>({ ...table, room, resuming: { series } });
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
