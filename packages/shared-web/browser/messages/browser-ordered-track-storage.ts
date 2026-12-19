import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALStoreDurability } from '@shared/al-contracts/al-policy.ts';
import { toALSequenceTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { AL_INBOUND_MAX_ORDERING_TRACKS } from '@shared/alm/inbound/admission/evict-al-inbound-ordering-tracks-past-cap.ts';
import { resolveALInboundStoreDurability } from '@shared/alm/inbound/lane/resolve-al-inbound-store-durability.ts';
import { isALOutboundSequencedRoomSend } from '@shared/alm/outbound/admission/sequencing/to-al-outbound-minting-plan.ts';
import type { ALStorageUnavailable } from '@shared/alm/storage/al-storage-unavailable.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';

/** A track's setting, and the send that fixed it while no other send has joined the track. */
interface BrowserOrderedTrackSetting {
    readonly durability: ALStoreDurability;
    readonly soleMsgId: string | undefined;
}

export namespace BrowserOrderedTrackStorage {
    /** What one send's `setTrack` changed: the track's setting before, and the one it left. */
    export interface Fix {
        readonly trackKey: string;
        readonly previous: BrowserOrderedTrackSetting | undefined;
        readonly setting: BrowserOrderedTrackSetting;
    }
}

/**
 * Whether the receivers of each ordering track this page's room sends take store its copies (ruling 2026-12-19). A
 * receiver keeps stored and unstored copies in separate records, so a track that mixed them would be heard out of
 * order. A receiver keeps its record of a track an hour after its last write (`computeALOrderingRecordEndMs`), past
 * every copy, so the page's first room send on a track fixes its setting for the life of the page, as its copy goes
 * out; past the receivers' own cap of tracks the setting of the track sent on least recently is forgotten, and its next
 * send fixes it again. It is the page's memory only: the WS server, whose ordered sends are all unstored, keeps none,
 * and a reload or the session's other tabs start without the page's settings (a stated limit).
 */
export class BrowserOrderedTrackStorage {
    private readonly tracks = new LatestRepository<string, BrowserOrderedTrackSetting>({
        evictsPerWindow: 0,
        maxEntries: AL_INBOUND_MAX_ORDERING_TRACKS
    });

    /**
     * Why a room send cannot join its track; `undefined` for one that can, or a send on no room track. A send that
     * missing storage would downgrade (`downgrade`) joins as the unstored copy it would be sent as, and on a track fixed
     * as stored it is refused (ruled 2026-12-19, "Refuse that send"). The track's only send so far may change its
     * setting: nothing of another send went out on it.
     */
    readRefusal(message: ALMessage, downgrade: ALStorageUnavailable | undefined): string | undefined {
        const trackKey = toRoomTrackKey(message);
        const fixed = trackKey === undefined ? undefined : this.tracks.read(trackKey);
        if (fixed === undefined || fixed.soleMsgId === message.id.msgId) {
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
     * A room send whose copy goes out as `downgrade` says, which `readRefusal` let join: the track's first send fixes
     * its setting, and changes it while it is the track's only send; a later send keeps the setting and moves its track
     * to the most recently sent, so the cap forgets the track sent on least recently first.
     */
    setTrack(
        message: ALMessage,
        downgrade: ALStorageUnavailable | undefined
    ): BrowserOrderedTrackStorage.Fix | undefined {
        const trackKey = toRoomTrackKey(message);
        if (trackKey === undefined) {
            return undefined;
        }
        const previous = this.tracks.read(trackKey);
        const msgId = message.id.msgId;
        const setting = previous === undefined || previous.soleMsgId === msgId
            ? { durability: toSentDurability(message, downgrade), soleMsgId: msgId }
            : { durability: previous.durability, soleMsgId: undefined };
        this.writeSetting(trackKey, setting);
        return { trackKey, previous, setting };
    }

    /**
     * Takes back a fix whose send no carrier took, unless another send changed the track since: the track is as it was
     * before, so a send of the other setting is not refused for a copy that never went out.
     */
    releaseTrack(fix: BrowserOrderedTrackStorage.Fix | undefined): void {
        if (fix === undefined || this.tracks.read(fix.trackKey) !== fix.setting) {
            return;
        }
        this.writeSetting(fix.trackKey, fix.previous);
    }

    private writeSetting(trackKey: string, setting: BrowserOrderedTrackSetting | undefined): void {
        this.tracks.delete(trackKey);
        if (setting !== undefined) {
            this.tracks.accept(trackKey, setting);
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
