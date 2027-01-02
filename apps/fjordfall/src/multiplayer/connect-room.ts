import { startRejoinAfterSuspension } from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import { toCanonicalGroupRef, type GroupRef } from '@shared/api/group-types.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';
import type { Invitation } from './host-permissions.ts';

export interface RoomEntry {
    readonly capacity?: number;
    readonly invitation?: Invitation;
    readonly roomId: string;
}
export interface RoomIdentity {
    readonly roomRef: GroupRef;
    readonly own: string;
    readonly director: string;
    readonly epoch: number;
}
/** Opens the room as the account that is signed in. */
export async function connectRoom({ roomId, capacity }: RoomEntry): Promise<RoomIdentity> {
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
            maxMembers: capacity ?? 4,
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

interface RoomConnectionWatch {
    /** The socket closed; the platform or the way back below opens it again. */
    dropped(): void;
    lost(): void;
}

/** Follows the page's connection to its room, and re-enters the room once the platform has ended that connection. */
export function watchRoomConnection(roomRef: GroupRef, watch: RoomConnectionWatch): () => void {
    const wayBack = startRejoinAfterSuspension({
        ws: rallar.ws,
        suspended: () => watch.dropped(),
        rejoin: async (signal) => {
            const { connected } = await rallar.start({
                connect: true,
                refreshRooms: true,
                refreshPeople: false,
                signal
            });
            if (!connected) {
                throw new Error('Cannot connect to the room.');
            }
            await rallar.rooms.enter({ roomRef, presenceOnly: true, signal });
        },
        failed: () => watch.lost()
    });
    const stops = [
        wayBack.stop,
        rallar.ws.onStatus(({ isOpen }) => {
            if (!isOpen) {
                watch.dropped();
            }
        }),
        rallar.ws.onLifecycle(({ kind, reason }) => {
            if (kind === 'disconnected' && reason === CONNECTION_REPLACED_CLOSE.reason) {
                watch.lost();
            }
        }, { emitCurrent: false }),
        rallar.auth.onChange(({ authenticated }) => {
            if (!authenticated) {
                watch.lost();
            }
        }, { emitCurrent: false })
    ];
    return () => stops.forEach((stop) => stop());
}

/** Until the page knows again that the host is in the room, the platform refuses what a guest sends to it. */
export function isRoomReachable(roomRef: GroupRef) {
    return rallar.ws.status().isOpen && rallar.director.status(roomRef).isFresh;
}

function readActiveSessions(roomRef: GroupRef) {
    const room = rallar.rooms.state().currentRoom;
    if (!room || !isSameGroupRef(room.group, roomRef)) {
        return [];
    }
    return room.activeSessions.filter((session) => session.status === 'active' && isSameGroupRef(session, roomRef));
}

export function resolvePrincipal(roomRef: GroupRef, sessionId: string) {
    return readActiveSessions(roomRef).find((session) => session.sessionId === sessionId)?.principalId;
}

/** Everyone else this page knows in the room. */
export function readOtherSessionIds({ roomRef, own }: RoomIdentity) {
    return readActiveSessions(roomRef).map((session) => session.sessionId).filter((id) => id !== own);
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
