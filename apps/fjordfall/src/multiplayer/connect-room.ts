import { rallar } from '@shared-web/browser/rallar.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import { toCanonicalGroupRef, type GroupRef } from '@shared/api/group-types.ts';
import type { Invitation } from './host-permissions.ts';

export interface Login {
    readonly username: string;
    readonly password: string;
    readonly capacity?: number;
    readonly invitation?: Invitation;
    readonly register: boolean;
    readonly roomId: string;
}
export interface RoomIdentity {
    readonly roomRef: GroupRef;
    readonly own: string;
    readonly director: string;
    readonly epoch: number;
}
export async function connectRoom(login: Login): Promise<RoomIdentity> {
    const { username, password, register, roomId } = login;
    if (register) {
        await rallar.auth.registerAndLogin({ username, password, displayName: username });
    }
    else {
        await rallar.auth.login({ username, password });
    }
    await rallar.start({ connect: true, refreshRooms: true, refreshPeople: false });
    const own = rallar.session()?.sessionId;
    if (!own) {
        throw new Error('Sign in failed.');
    }
    const snapshot = roomId
        ? await rallar.rooms.join({ applicationId: 'fjordfall', workspaceId: 'default', groupId: roomId })
        : await rallar.rooms.createAndSwitch({
            displayName: 'Fjordfall',
            joinMode: 'open',
            directoryListing: 'unlisted',
            maxMembers: login.capacity ?? 4,
            maxSessionsPerMember: 1
        });
    const roomRef = toCanonicalGroupRef(snapshot.group);
    const appointment = roomId
        ? readRallarGroupDirectorAppointment(snapshot.group.metadata)
        : (await rallar.director.appoint(roomRef)).appointment;
    if (!appointment) {
        throw new Error('The room has no host.');
    }
    return { roomRef, own, director: appointment.sessionId, epoch: appointment.epoch };
}
export function resolvePrincipal(roomRef: GroupRef, sessionId: string) {
    const room = rallar.rooms.state().currentRoom;
    if (!room || !isSameGroupRef(room.group, roomRef)) {
        return;
    }
    return room.activeSessions.find((session) =>
        session.sessionId === sessionId && session.status === 'active' && isSameGroupRef(session, roomRef)
    )?.principalId;
}
export async function disconnectRoom() {
    try {
        const room = rallar.rooms.state().currentRoom;
        const session = rallar.session();
        // Signing out ends the host session. Removing the sole owner would invalidate the room.
        if (room && session && room.group.ownerPrincipalId !== session.clientId) {
            await rallar.rooms.leave({ roomRef: toCanonicalGroupRef(room.group) });
        }
    }
    finally {
        try {
            if (rallar.session()) {
                await rallar.auth.logout();
            }
        }
        finally {
            await rallar.disconnect();
        }
    }
}
