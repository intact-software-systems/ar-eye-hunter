import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALStoreDurability } from '@shared/al-contracts/al-policy.ts';
import { toALSequenceTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { resolveALMessageEffectiveExpireAtMs } from '@shared/al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { resolveALInboundStoreDurability } from '@shared/alm/inbound/lane/resolve-al-inbound-store-durability.ts';
import { isALOutboundSequencedRoomSend } from '@shared/alm/outbound/admission/sequencing/to-al-outbound-minting-plan.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';

/**
 * Whether the receivers of each ordering track this page's room sends take store its copies (ruling 2026-12-19). A
 * receiver keeps stored and unstored copies in separate records, so a track that mixed them would be heard out of
 * order; the first room send of a track fixes its setting, until that send's expiry, which is how long its head lives.
 * It is the page's memory only: the WS server, whose ordered sends are all unstored, keeps none, and a reload or the
 * session's other tabs start without the page's facts (a stated limit).
 */
export class BrowserOrderedTrackStorage {
    private readonly tracks = new LatestRepository<string, ALStoreDurability>({ evictsPerWindow: 0 });

    /** Why a room send cannot join its track; `undefined` for one that can, or a send on no room track. */
    readRefusal(message: ALMessage, nowMs: number): string | undefined {
        const trackKey = toRoomTrackKey(message);
        if (trackKey === undefined) {
            return undefined;
        }
        this.tracks.deleteExpiredAt(nowMs);
        const fixed = this.tracks.readAt(trackKey, nowMs);
        const durability = resolveALInboundStoreDurability(message);
        return fixed === undefined || fixed === durability
            ? undefined
            : `Ordering track ${trackKey} carries ${toStorageName(fixed)} sends; a ${toStorageName(durability)} send ` +
                'cannot join it, as its receivers keep the two apart';
    }

    /** Records an admitted room send's setting for its track, kept until the latest such send expires. */
    setTrack(message: ALMessage, nowMs: number): void {
        const trackKey = toRoomTrackKey(message);
        const expireAtEpochMs = resolveALMessageEffectiveExpireAtMs(message);
        if (trackKey === undefined || expireAtEpochMs === undefined) {
            return;
        }
        this.tracks.acceptAt({
            key: trackKey,
            value: resolveALInboundStoreDurability(message),
            nowEpochMs: nowMs,
            expireAtEpochMs
        });
    }
}

function toRoomTrackKey(message: ALMessage): string | undefined {
    return isALOutboundSequencedRoomSend(message) ? toALSequenceTrackKey(message) : undefined;
}

function toStorageName(durability: ALStoreDurability): string {
    return durability === 'durable' ? 'stored (local-inbox)' : 'unstored';
}
