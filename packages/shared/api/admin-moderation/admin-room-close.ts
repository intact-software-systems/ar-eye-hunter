import type { GroupRef } from '../group-types.ts';

export interface AdminRoomCloseResponse {
    readonly groupRef: GroupRef;
    /** Whether the room had closed before this request, which then changed nothing. */
    readonly alreadyClosed: boolean;
}
