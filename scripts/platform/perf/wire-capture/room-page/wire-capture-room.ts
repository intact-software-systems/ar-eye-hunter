import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarGroupPresencePolicy } from '@shared-web/browser/session/group-presence-policy.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

const SCOPE = { applicationId: 'wire-capture', workspaceId: 'default' } as const;
const START = { connect: true, refreshRooms: true, refreshPeople: false } as const;

/** A room and nothing else: no director, no game, so every recorded byte is the platform's or the note's. */
const captureRoom = {
    async enter(
        input: Readonly<{ apiBaseUrl: string; username: string; groupPresence: RallarGroupPresencePolicy | null; }>
    ): Promise<void> {
        await rallar.setup({
            apiBaseUrl: input.apiBaseUrl,
            ...SCOPE,
            ...(input.groupPresence === null ? {} : { groupPresence: input.groupPresence }),
            start: START
        });
        await rallar.auth.registerAndLogin({
            username: input.username,
            displayName: input.username,
            password: 'Local-capture-only-48!'
        });
        await rallar.start(START);
    },
    async createRoom(maxMembers: number): Promise<GroupRef> {
        const created = await rallar.rooms.createAndSwitch({
            ...SCOPE,
            displayName: 'Wire capture',
            joinMode: 'open',
            maxMembers
        });
        const { applicationId, workspaceId, groupId } = created.group;
        return { applicationId, workspaceId, groupId };
    },
    async joinRoom(roomRef: GroupRef): Promise<void> {
        await rallar.rooms.join(roomRef);
    },
    readActiveSessionCount(): number {
        return rallar.rooms.state().currentRoom?.activeSessions.length ?? 0;
    },
    sendNotes(roomRef: GroupRef, intervalMs: number): void {
        const notes = rallar.rooms.session(roomRef).message<{ readonly count: number; readonly text: string; }>('note');
        let count = 0;
        setInterval(() => {
            count += 1;
            notes.send({ count, text: 'A small room message.' }, { strategy: 'ws' });
        }, intervalMs);
    }
};

export type WireCaptureRoom = typeof captureRoom;

declare global {
    interface Window {
        wireCaptureRoom: WireCaptureRoom;
    }
}

window.wireCaptureRoom = captureRoom;
