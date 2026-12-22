import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import {
    DEFAULT_REALTIME_DATA_CHANNEL_LANE,
    rallar,
    type RallarRoomSession,
    type RallarStartOptions
} from '@shared-web/browser/rallar.ts';
import { readRoomEntryDestination, toRoomEntryUrl } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { createDefaultRallarGameLanePresets } from '@shared-web/game/mod.ts';
import { Either } from '@shared/resilience/Either.ts';

import { catalogue } from './catalogue.ts';

export interface Invitation {
    readonly link: string;
    readonly code: string;
}
export interface TableRoom {
    readonly game: typeof catalogue[number];
    readonly room: RallarRoomSession;
    readonly invitation?: Invitation;
}

const scope = { applicationId: 'rallar-table', workspaceId: 'default' };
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

export async function createTable(game: TableRoom['game'], signal: AbortSignal): Promise<Either<string, TableRoom>> {
    const created = await rallar.rooms.createAndSwitch({
        ...scope,
        displayName: game.name,
        metadata: { gameId: game.id, rulesVersion: game.version },
        joinMode: 'code',
        directoryListing: 'unlisted',
        maxMembers: 2,
        maxSpectators: 0,
        maxSessionsPerMember: 1,
        signal
    });
    const room = rallar.rooms.session(created.group);
    try {
        const code = await rallar.rooms.rotateJoinCode(room.roomRef, { signal });
        const link = toRoomEntryUrl(location.origin + location.pathname, {
            intent: 'join',
            roomRef: room.roomRef,
            joinCode: null,
            participation: 'player'
        }).right;
        if (link) {
            const url = new URL(link);
            url.searchParams.set('game', game.id);
            return Either.ofRight({ room, game, invitation: { link: url.href, code: code.joinCode } });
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
    const url = URL.parse(link);
    const game = catalogue.find((entry) => entry.id === url?.searchParams.get('game'));
    const destination = readRoomEntryDestination(link, scope).right;
    if (
        !game || !destination || destination.intent !== 'join' || destination.joinCode !== null ||
        url?.origin !== location.origin
    ) {
        return Either.ofLeft('Check the table link and try again.');
    }
    const { group } = await rallar.rooms.join({
        roomRef: destination.roomRef,
        joinCode: String(form.get('code')).trim(),
        participation: 'player',
        signal
    });
    const room = rallar.rooms.session(group);
    if (group.metadata.gameId !== game.id || group.metadata.rulesVersion !== game.version) {
        await room.leave();
        return Either.ofLeft(
            group.metadata.gameId === game.id
                ? 'The rules have changed. Update both browsers and create a new table.'
                : 'This table is for a different game. Use the original link from your friend.'
        );
    }
    return Either.ofRight({ room, game });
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
    if (table.invitation) {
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
