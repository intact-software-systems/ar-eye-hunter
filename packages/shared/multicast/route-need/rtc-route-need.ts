import type { GroupRef } from '../../api/group-types.ts';

export const RTC_ROUTE_NEED_TYPE = 'route-need';

/**
 * What a page tells its neighbours in an earlier layout of a room while no later one works there yet: the layout has
 * not arrived, or a connection it needs is still opening (D1439). It crosses the data channel beside the
 * heartbeat and is no room message.
 */
export interface RtcRouteNeed {
    readonly type: typeof RTC_ROUTE_NEED_TYPE;
    readonly applicationId: string;
    readonly workspaceId: string;
    readonly groupId: string;
    /** The version of the layout the asking page wants kept: the newest one that works there. */
    readonly layoutVersion: number;
    /** For how long, from its arrival. A page that passes the need on states what is left, so a need ends everywhere. */
    readonly neededForMs: number;
}

export function toRtcRouteNeed(
    roomRef: GroupRef,
    { layoutVersion, neededForMs }: Pick<RtcRouteNeed, 'layoutVersion' | 'neededForMs'>
): RtcRouteNeed {
    const { applicationId, workspaceId, groupId } = roomRef;
    return { type: RTC_ROUTE_NEED_TYPE, applicationId, workspaceId, groupId, layoutVersion, neededForMs };
}

export function isRtcRouteNeed(value: unknown): value is RtcRouteNeed {
    return typeof value === 'object' && value !== null &&
        'type' in value && value.type === RTC_ROUTE_NEED_TYPE &&
        'applicationId' in value && typeof value.applicationId === 'string' &&
        'workspaceId' in value && typeof value.workspaceId === 'string' &&
        'groupId' in value && typeof value.groupId === 'string' &&
        'layoutVersion' in value && typeof value.layoutVersion === 'number' &&
        'neededForMs' in value && typeof value.neededForMs === 'number' && value.neededForMs > 0;
}
