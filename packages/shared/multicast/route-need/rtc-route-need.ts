import type { GroupRef } from '../../api/group-types.ts';

export const RTC_ROUTE_NEED_TYPE = 'route-need';

/**
 * What a page tells its neighbours in a room's earlier layout while the layout after it does not work there yet: the
 * layout has not arrived, or a connection it needs is still opening (D1439). It crosses the data channel beside the
 * heartbeat and is no room message.
 */
export interface RtcRouteNeed {
    readonly type: typeof RTC_ROUTE_NEED_TYPE;
    readonly applicationId: string;
    readonly workspaceId: string;
    readonly groupId: string;
    /** For how long, from its arrival. A page that passes the need on states what is left, so a need ends everywhere. */
    readonly neededForMs: number;
}

export function toRtcRouteNeed(roomRef: GroupRef, neededForMs: number): RtcRouteNeed {
    const { applicationId, workspaceId, groupId } = roomRef;
    return { type: RTC_ROUTE_NEED_TYPE, applicationId, workspaceId, groupId, neededForMs };
}

export function isRtcRouteNeed(value: unknown): value is RtcRouteNeed {
    return typeof value === 'object' && value !== null &&
        'type' in value && value.type === RTC_ROUTE_NEED_TYPE &&
        'applicationId' in value && typeof value.applicationId === 'string' &&
        'workspaceId' in value && typeof value.workspaceId === 'string' &&
        'groupId' in value && typeof value.groupId === 'string' &&
        'neededForMs' in value && typeof value.neededForMs === 'number' && value.neededForMs > 0;
}
