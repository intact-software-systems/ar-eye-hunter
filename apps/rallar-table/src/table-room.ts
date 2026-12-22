import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import {
    DEFAULT_REALTIME_DATA_CHANNEL_LANE,
    rallar,
    type RallarRoomSession,
    type RallarStartOptions
} from '@shared-web/browser/rallar.ts';
import { readRoomEntryDestination, toRoomEntryUrl } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { createDefaultRallarGameLanePresets } from '@shared-web/game/mod.ts';

import { catalogue } from './catalogue.ts';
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

export interface Invitation {
    readonly link: string;
    readonly code: string;
}
export interface TableRoom {
    readonly game: typeof catalogue[number];
    readonly room: RallarRoomSession;
    readonly invitation?: Invitation;
}

export async function createTable(title: string, signal: AbortSignal): Promise<TableRoom> {
    const game = catalogue.find((entry) => entry.name === title);
    if (!game) {
        throw new Error('Unknown game');
    }
    const created = await rallar.rooms.createAndSwitch({
        ...scope,
        displayName: title,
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
        if (!link) {
            throw new Error('Cannot share this table');
        }
        const url = new URL(link);
        url.searchParams.set('game', game.id);
        return { room, game, invitation: { link: url.href, code: code.joinCode } };
    }
    catch (error) {
        await rallar.rooms.archive(room.roomRef);
        throw error;
    }
}

export async function joinTable(form: FormData, signal: AbortSignal): Promise<TableRoom> {
    const link = String(form.get('link')).trim();
    const url = new URL(link);
    const game = catalogue.find((entry) => entry.id === url.searchParams.get('game'));
    const destination = readRoomEntryDestination(link, scope).right;
    if (
        !game || !destination || destination.intent !== 'join' || destination.joinCode !== null ||
        url.origin !== location.origin
    ) {
        throw new Error('Invalid table link');
    }
    const room = await rallar.rooms.enter({
        roomRef: destination.roomRef,
        joinCode: String(form.get('code')).trim(),
        participation: 'player',
        signal
    });
    return { room, game };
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
