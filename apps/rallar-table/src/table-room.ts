import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { toSignInFailure } from '@shared-web/browser/auth/to-sign-in-failure.ts';
import {
    DEFAULT_REALTIME_DATA_CHANNEL_LANE,
    rallar,
    type RallarRoomSession,
    type RallarStartOptions
} from '@shared-web/browser/rallar.ts';
import { toRoomEntryUrl } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { createDefaultRallarGameLanePresets } from '@shared-web/game/mod.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { catalogue } from './catalogue.ts';
import type { FriendVisit } from './game-night/game-night-navigation.ts';
import { leavePrivateTable } from './private/leave-private-table.ts';
import { openPrivateTable } from './private/open-private-table.ts';
import {
    tableMetadata,
    tableRules,
    type FriendAuthority
} from './private/private-table-rules.ts';
import { invitationBase, readInvitation } from './read-invitation.ts';
import { scope } from './table-participants.ts';

export interface Invitation {
    readonly link: string;
    readonly code: string;
}
export interface TableRoom {
    readonly authority: FriendAuthority;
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

export interface TableChoice {
    readonly game: TableRoom['game'];
    readonly playerCount: number;
    readonly authority: FriendAuthority;
}

interface RoomOptions extends TableChoice {
    readonly signal: AbortSignal;
    readonly joinMode: 'code' | 'invite-only';
}
export async function openRoom({ game, signal, playerCount, authority, joinMode }: RoomOptions) {
    const created = await rallar.rooms.createAndSwitch({
        ...scope,
        displayName: game.name,
        metadata: tableMetadata(game, playerCount, authority),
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
    choice: TableChoice,
    signal: AbortSignal
): Promise<Either<string, TableRoom>> {
    const { game, playerCount, authority } = choice;
    const room = await openRoom({ ...choice, signal, joinMode: 'code' });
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
                authority,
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
        signal
    });
    return admitPlayer(group, game);
}

function resolveAccountRules(group: GroupSnapshot['group']) {
    const rules = tableRules(group);
    if (
        rules && !group.temporaryPlayerRoom && rules.playerCount === group.maxMembers &&
        group.maxSessionsPerMember === 1
    ) {
        return rules;
    }
}

export async function admitPlayer(
    group: GroupSnapshot['group'],
    game: TableRoom['game']
): Promise<Either<string, TableRoom>> {
    const room = rallar.rooms.session(group);
    const rules = resolveAccountRules(group);
    if (!rules || rules.gameId !== game.id || rules.rulesVersion !== game.version) {
        await room.leave();
        return Either.ofLeft(
            group.metadata.gameId === game.id
                ? 'The rules have changed. Update both browsers and create a new table.'
                : 'This table is for a different game. Use the original link from your friend.'
        );
    }
    return Either.ofRight({ room, game, count: rules.playerCount, authority: rules.authority, creator: false });
}

export async function leaveTable(table: TableRoom) {
    if (table.temporary) {
        await leavePrivateTable(table);
    }
    else if (table.creator) {
        await rallar.rooms.archive(table.room.roomRef);
    }
    else {
        await table.room.leave();
    }
}

export async function resumeTable(visit: FriendVisit, signal: AbortSignal): Promise<TableRoom | undefined> {
    if (visit.privateSeat === 'waiting' || visit.privateSeat === 'playing') {
        const table = await openPrivateTable({ kind: 'return', roomRef: { ...scope, groupId: visit.groupId } }, signal);
        if (rallar.session()?.clientId !== visit.principalId) {
            return;
        }
        return visit.privateSeat === 'playing' ? { ...table, resuming: { series: visit.series } } : table;
    }
    if (rallar.session()?.clientId !== visit.principalId) {
        return;
    }
    const roomRef = { ...scope, groupId: visit.groupId };
    const room = rallar.rooms.session(roomRef);
    await room.refresh({ signal });
    const snapshot = room.snapshot();
    if (
        !snapshot || snapshot.group.status !== 'active' || snapshot.group.eventRoom ||
        !snapshot.members.some((member) =>
            member.principalId === visit.principalId && member.status === 'active' && member.role !== 'spectator'
        )
    ) {
        return;
    }
    const { group } = snapshot;
    const rules = resolveAccountRules(group);
    const game = catalogue.find((entry) => entry.id === rules?.gameId);
    if (!game || !rules || game.version !== rules.rulesVersion) {
        return;
    }
    await rallar.rooms.enter({ roomRef, presenceOnly: true, leaveCurrent: false, signal });
    return {
        room,
        game,
        creator: group.ownerPrincipalId === visit.principalId,
        count: rules.playerCount,
        authority: rules.authority,
        resuming: { series: visit.series }
    };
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
