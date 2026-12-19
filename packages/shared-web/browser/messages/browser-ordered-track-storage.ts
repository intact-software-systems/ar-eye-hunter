import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALStoreDurability } from '@shared/al-contracts/al-policy.ts';
import { toALSequenceTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { AL_INBOUND_MAX_ORDERING_TRACKS } from '@shared/alm/inbound/admission/evict-al-inbound-ordering-tracks-past-cap.ts';
import { resolveALInboundStoreDurability } from '@shared/alm/inbound/lane/resolve-al-inbound-store-durability.ts';
import { isALOutboundSequencedRoomSend } from '@shared/alm/outbound/admission/sequencing/to-al-outbound-minting-plan.ts';
import type { ALStorageUnavailable } from '@shared/alm/storage/al-storage-unavailable.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';

/** A track's setting, and the send that fixed it. */
interface BrowserOrderedTrackSetting {
    readonly durability: ALStoreDurability;
    readonly fixedByMsgId: string;
}

/**
 * Whether the receivers of each ordering track this page's room sends take store its copies (ruling 2026-12-19). A
 * receiver keeps stored and unstored copies in separate records, so a track that mixed them would be heard out of
 * order. A receiver keeps its record of a track an hour after its last write (`computeALOrderingRecordEndMs`), past
 * every copy, so the page's first room send on a track fixes its setting for the life of the page; past the receivers'
 * own cap of tracks the setting of the track sent on least recently is forgotten, and its next send fixes it again. It is the page's memory
 * only: the WS server, whose ordered sends are all unstored, keeps none, and a reload or the session's other tabs start
 * without the page's settings (a stated limit).
 */
export class BrowserOrderedTrackStorage {
    private readonly tracks = new LatestRepository<string, BrowserOrderedTrackSetting>({
        evictsPerWindow: 0,
        maxEntries: AL_INBOUND_MAX_ORDERING_TRACKS
    });

    /**
     * Why a room send cannot join its track; `undefined` for one that can, or a send on no room track. A send that
     * missing storage would downgrade (`downgrade`) joins as the unstored copy it would be sent as, and on a track fixed
     * as stored it is refused (ruled 2026-12-19, "Refuse that send").
     */
    readRefusal(message: ALMessage, downgrade: ALStorageUnavailable | undefined): string | undefined {
        const trackKey = toRoomTrackKey(message);
        const fixed = trackKey === undefined ? undefined : this.tracks.read(trackKey);
        if (fixed === undefined || fixed.fixedByMsgId === message.id.msgId) {
            return undefined;
        }
        if (downgrade !== undefined && fixed.durability === 'durable') {
            return `Storage is unavailable (${downgrade.cause}) on stored ordering track ${trackKey}; this send would ` +
                'go unstored and mix it, so it is refused rather than downgraded';
        }
        const durability = toSentDurability(message, downgrade);
        return fixed.durability === durability
            ? undefined
            : `Ordering track ${trackKey} carries ${toStorageName(fixed.durability)} sends; ` +
                `${toStorageName(durability, 'article')} send cannot join it, as its receivers keep the two apart`;
    }

    /**
     * Fixes the track's setting from its first admitted room send, as it is sent; a later send keeps the setting and
     * moves its track to the most recently sent, so the cap forgets the track sent on least recently first.
     */
    setTrack(message: ALMessage, downgrade: ALStorageUnavailable | undefined): void {
        const trackKey = toRoomTrackKey(message);
        if (trackKey === undefined) {
            return;
        }
        const fixed = this.tracks.read(trackKey);
        this.tracks.delete(trackKey);
        this.tracks.accept(
            trackKey,
            fixed ?? { durability: toSentDurability(message, downgrade), fixedByMsgId: message.id.msgId }
        );
    }

    /**
     * A room send that storage downgraded to memory: the track its send fixed takes the setting it was sent with. A
     * track an earlier send fixed keeps its own.
     */
    setDowngraded(message: ALMessage): void {
        const trackKey = toRoomTrackKey(message);
        if (trackKey !== undefined && this.tracks.read(trackKey)?.fixedByMsgId === message.id.msgId) {
            this.tracks.accept(trackKey, { durability: 'volatile', fixedByMsgId: message.id.msgId });
        }
    }
}

function toRoomTrackKey(message: ALMessage): string | undefined {
    return isALOutboundSequencedRoomSend(message) ? toALSequenceTrackKey(message) : undefined;
}

function toSentDurability(message: ALMessage, downgrade: ALStorageUnavailable | undefined): ALStoreDurability {
    return downgrade === undefined ? resolveALInboundStoreDurability(message) : 'volatile';
}

function toStorageName(durability: ALStoreDurability, article?: 'article'): string {
    if (durability === 'durable') {
        return article === undefined ? 'stored (local-inbox)' : 'a stored (local-inbox)';
    }
    return article === undefined ? 'unstored' : 'an unstored';
}
