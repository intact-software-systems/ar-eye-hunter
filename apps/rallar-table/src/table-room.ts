import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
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

import type { catalogue } from './catalogue.ts';
import { playerCounts } from './catalogue.ts';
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
    readonly invitation?: Invitation;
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

export async function authenticate(form: FormData, register: boolean, signal: AbortSignal) {
    const username = String(form.get('username')).trim();
    const password = String(form.get('password'));
    if (register) {
        await rallar.auth.registerAndLogin({ username, password, displayName: username }, { signal });
    }
    else {
        await rallar.auth.login({ username, password }, { signal });
    }
    const result = await rallar.start({ ...start, signal });
    if (!result.connected || !result.session) {
        throw new Error('Connection unavailable');
    }
    return result.session.username;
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
    const created = await rallar.rooms.createAndSwitch({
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
        signal
    });
    return admitPlayer(group, game);
}
export async function admitPlayer(
    group: GroupSnapshot['group'],
    game: TableRoom['game']
): Promise<Either<string, TableRoom>> {
    const room = rallar.rooms.session(group);
    if (
        group.maxMembers === null || !playerCounts(game).includes(group.maxMembers) ||
        group.metadata.playerCount !== group.maxMembers || group.metadata.gameId !== game.id ||
        group.metadata.rulesVersion !== game.version
    ) {
        await room.leave();
        return Either.ofLeft(
            group.metadata.gameId === game.id
                ? 'The rules have changed. Update both browsers and create a new table.'
                : 'This table is for a different game. Use the original link from your friend.'
        );
    }
    return Either.ofRight({ room, game, count: group.maxMembers, creator: false });
}

export function accessFailure(error: Error, fallback: string) {
    if (error instanceof ApiHttpError) {
        if (error.policyError?.code === 'group-full') {
            return 'This table is full.';
        }
        if (error.status === 404 || error.status === 410) {
            return 'This table has closed or expired.';
        }
    }
    return fallback;
}

export async function leaveTable(table: TableRoom) {
    if (table.creator) {
        await rallar.rooms.archive(table.room.roomRef);
    }
    else {
        await table.room.leave();
    }
}

export async function reconnectTable(room: RallarRoomSession, signal: AbortSignal) {
    const result = await rallar.start({ ...start, signal });
    if (!result.connected) {
        throw new Error('Cannot connect');
    }
    await rallar.rooms.enter({ roomRef: room.roomRef, presenceOnly: true, signal });
}
