import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { resolveALMessageEffectiveExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundMessageRuntime
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '../../alm/outbound/al-outbound-transport-message.ts';
import { computeALOutboundDefaultExpiresAtMs } from '../../alm/outbound/to-al-outbound-message.ts';
import type { OverlayInfo } from '../../api/api-config.ts';
import { LatestRepository } from '../../cache/LatestRepository.ts';
import { isHeldUntilNamedLayoutArrives } from '../../repository/is-accepted-room-layout-overlay.ts';
import { isOverlayIdentity, toOverlayLayoutIdentity } from '../../repository/to-overlay-layout-identity.ts';
import type { OverlayMulticasterContext } from '../overlay-multicast-contracts.ts';
import { toRtcChildCopyKey } from './rtc-child-copy-order.ts';

interface RtcHeldRouteForward {
    /** The layout the message was last taken in or passed on over. */
    readonly overlay: OverlayInfo;
    /** Everyone this session passed the message on to since it began to wait for a layout. */
    readonly servedPeerIds: readonly string[];
}

/**
 * Whom this session passed another session's message on to over the layout it held, while the one its room names had not
 * arrived. That one can hang more sessions below this one, and only they still need the message (D1439).
 */
export class RtcHeldRouteForwards {
    readonly #clock: ALOutboundMessageRuntime.Clock;
    readonly #forwardByMessageKey = new LatestRepository<string, RtcHeldRouteForward>();

    constructor(clock: ALOutboundMessageRuntime.Clock) {
        this.#clock = clock;
    }

    /**
     * Records whom `plan` passes the message on to while `context` holds a layout until the named one arrives; it is kept
     * until the message expires. Over the layout the room names nothing more is awaited, and the record ends.
     */
    acceptForward(
        msg: ALMessage,
        context: OverlayMulticasterContext | undefined,
        plan: Pick<ALOutboundDispatchPlan<ALOutboundTransportMessage>, 'preparedMessages'>
    ): void {
        const key = toRtcChildCopyKey(msg);
        if (context === undefined || !isHeldUntilNamedLayoutArrives(context.overlay, context.room.group)) {
            this.#forwardByMessageKey.delete(key);
            return;
        }
        const earlierPeerIds = this.#forwardByMessageKey.readAt(key, this.#clock.nowMs())?.servedPeerIds ?? [];
        const peerIds = plan.preparedMessages.flatMap((prepared) => prepared.forwarding?.nextHopPeerIds ?? []);
        this.#setForward(msg, {
            overlay: context.overlay,
            servedPeerIds: [...new Set([...earlierPeerIds, ...peerIds])]
        });
    }

    /**
     * Records a message this session took in over the layout it holds, whether or not that layout puts anyone below it to
     * pass the message on to.
     */
    acceptAdmission(msg: ALMessage, context: OverlayMulticasterContext | undefined): void {
        const isRecorded = this.#forwardByMessageKey.readAt(toRtcChildCopyKey(msg), this.#clock.nowMs()) !== undefined;
        if (
            context !== undefined && !isRecorded && isHeldUntilNamedLayoutArrives(context.overlay, context.room.group)
        ) {
            this.#setForward(msg, { overlay: context.overlay, servedPeerIds: [] });
        }
    }

    #setForward(msg: ALMessage, value: RtcHeldRouteForward): void {
        this.#forwardByMessageKey.acceptAt({
            key: toRtcChildCopyKey(msg),
            value,
            nowEpochMs: this.#clock.nowMs(),
            expireAtEpochMs: resolveALMessageEffectiveExpireAtMs(msg) ?? computeALOutboundDefaultExpiresAtMs(msg)
        });
    }

    /** Whom the message reached over earlier layouts than `overlay`; undefined when it waited for none. */
    readServedPeerIds(msg: ALMessage, overlay: OverlayInfo): readonly string[] | undefined {
        const forward = this.#forwardByMessageKey.readAt(toRtcChildCopyKey(msg), this.#clock.nowMs());
        return forward === undefined || isOverlayIdentity(forward.overlay, toOverlayLayoutIdentity(overlay))
            ? undefined
            : forward.servedPeerIds;
    }
}
