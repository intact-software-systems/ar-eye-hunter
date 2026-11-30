import type { GroupSnapshot } from '@shared/api/group-types.ts';

/**
 * The group a layout is planned from: a draining session is still an active, authorized member, but the next layout
 * leaves it out, so its relay hands its subtree on before it leaves. Only the planner, its RTT pairs and its input
 * fingerprint read this view; authorization and delivery read the group itself.
 */
export function toTopologyPlanningGroup(group: GroupSnapshot): GroupSnapshot {
    return {
        ...group,
        activeSessions: group.activeSessions.filter((session) => session.drainingAtEpochMs === null)
    };
}
