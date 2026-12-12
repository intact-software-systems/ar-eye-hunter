import type { RallarLeaveRoomOptions } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import type { GroupMemberStatus, GroupSnapshot } from '@shared/api/group-types.ts';

import type { BlackBoxRallarConnectionConfig } from '../black-box-rallar-operation-contracts.ts';
import { blackBoxRallarRoomRefOf, blackBoxRallarScopeOf } from '../black-box-rallar-operation-policy.ts';
import type { BlackBoxBrowserRallarRuntimeDependency } from '../browser-rallar-runtime-composition.ts';

/** What the page's own leave answered: the room it left, and the page's own member status in that answer. */
export interface BlackBoxRallarRoomLeaveDiagnostics {
    readonly roomId: string;
    /** `null` when the leave answered no room snapshot, or one without the page's member. */
    readonly memberStatus: GroupMemberStatus | null;
}

/** A leave that names the room it leaves. */
export interface BlackBoxRallarRoomLeaveOptions extends RallarLeaveRoomOptions {
    readonly roomId: string;
}

/** The leave of the room a connection names, current room cleared, under the connection's own timeout. */
export function toBlackBoxRallarRoomLeaveOptions(
    config: BlackBoxRallarConnectionConfig,
    roomId: string
): BlackBoxRallarRoomLeaveOptions {
    return {
        roomId,
        roomRef: blackBoxRallarRoomRefOf(config),
        scope: blackBoxRallarScopeOf(config),
        clearCurrent: true,
        timeoutMs: config.rallar.timeoutMs
    };
}

/**
 * `rooms.leave`: the page leaves the room its connection names through its own `rallar.rooms.leave`, so its room
 * cache holds the leave's answer, as an application's page does after it leaves.
 */
export async function leaveBlackBoxRallarRoom(
    rallar: Pick<BlackBoxBrowserRallarRuntimeDependency, 'rooms' | 'session'>,
    config: BlackBoxRallarConnectionConfig
): Promise<BlackBoxRallarRoomLeaveDiagnostics> {
    if (!config.roomId) {
        throw new TypeError('rooms.leave needs a connection that names a room.');
    }
    const snapshot = await rallar.rooms.leave(toBlackBoxRallarRoomLeaveOptions(config, config.roomId));
    return { roomId: config.roomId, memberStatus: readOwnMemberStatus(snapshot, rallar.session()?.clientId) };
}

function readOwnMemberStatus(
    snapshot: GroupSnapshot | undefined,
    principalId: string | undefined
): GroupMemberStatus | null {
    return snapshot?.members.find((member) => member.principalId === principalId)?.status ?? null;
}
