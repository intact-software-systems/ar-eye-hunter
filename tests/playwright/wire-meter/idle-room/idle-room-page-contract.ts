import type { GroupRef } from '../../../../packages/shared/api/group-types.ts';

export interface IdleRoomPageSignIn {
    readonly apiBaseUrl: string;
    readonly username: string;
}

/** What one member of the idle room does. */
export interface IdleRoomPage {
    signIn(input: IdleRoomPageSignIn): Promise<void>;
    createRoom(maxMembers: number): Promise<GroupRef>;
    joinRoom(room: GroupRef): Promise<void>;
}

declare global {
    interface Window {
        idleRoomPage: IdleRoomPage;
    }
}
