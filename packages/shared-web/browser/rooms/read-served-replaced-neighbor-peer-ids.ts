import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { readGroupMemberSessionIds } from '@shared/api/group-client-views.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { readConfiguredValue } from '@shared/cache/RepositoryManager.ts';
import { resolveRtcRoomRoutingEdges } from '@shared/multicast/room-authority/resolve-rtc-room-routing-edges.ts';
import {
    readableLayoutTransitionsCache,
    readLayoutTransitionClockEpochMs
} from '@shared/repository/overlays-repository.ts';

/**
 * The connected neighbours of the layouts `accepted` replaced that the page still serves (D1439): a page that lacks a
 * connection of the new layout hears its direct sends over the one before.
 */
export function readServedReplacedNeighborPeerIds(
    { middleware }: Pick<ApiMiddleware, 'middleware'>,
    snapshot: GroupSnapshot,
    accepted: OverlayInfo
): readonly string[] {
    const { webRtcConnectionService, webRtcOverlayMulticastManager } = middleware;
    const edges = readConfiguredValue(() =>
        resolveRtcRoomRoutingEdges({
            roomRef: snapshot.group,
            accepted,
            layoutChanges: {
                transitions: readableLayoutTransitionsCache().read(toScopedOverlayId(snapshot.group)) ?? [],
                replacedLayoutOverlapMs: webRtcOverlayMulticastManager.replacedLayoutOverlapMs,
                planned: null
            },
            authorizedPeerIds: readGroupMemberSessionIds(snapshot),
            nowMs: readLayoutTransitionClockEpochMs()
        })
    );
    return (edges?.previous?.neighborPeerIds ?? []).filter((peerId) =>
        webRtcConnectionService.readPeer(peerId)?.channel.isOpen() === true
    );
}
