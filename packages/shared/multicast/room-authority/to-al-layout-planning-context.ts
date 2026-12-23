import type { ALMessagePlanningContext } from '../../al-contracts/al-policy.ts';
import type { OverlayInfo } from '../../api/api-config.ts';
import type { RtcLayoutsInForce } from '../dispatch-plan/to-rtc-served-recipient-peer-ids.ts';
import type { RtcRoomSnapshotAdmission } from './rtc-room-snapshot-admission.ts';

export function toALLayoutPlanningContext(
    admission: RtcRoomSnapshotAdmission,
    overlay: OverlayInfo | undefined
): Pick<ALMessagePlanningContext, 'groupMemberPeerIds' | 'overlayNeighborPeerIds'> & RtcLayoutsInForce {
    const authorized = admission.kind === 'authorized' ? admission : undefined;
    return {
        groupMemberPeerIds: authorized?.memberPeerIds ?? [],
        overlayNeighborPeerIds: authorized?.forwardingPeerIds ?? [],
        overlayNextHopsBySessionId: overlay?.nextHopsBySessionId,
        replacedOverlayLayouts: authorized?.replacedOverlayLayouts ?? []
    };
}
