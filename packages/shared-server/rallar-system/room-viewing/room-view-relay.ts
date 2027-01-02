import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { resolveActiveGroupSessionMember } from '@shared/api/group-member-presence.ts';
import { isPresentRoomPlayer } from '@shared/api/group-presence/present-room-players.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeRoomView, type RoomView } from '@shared/api/room-viewing/room-view.ts';
import { KeyedRateLimiter } from '@shared/cache/keyed-rate-limiter.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';

import type { ReplicaLinkReceivedNotice } from '../replica-link/replica-link-frame.ts';
import type { ReplicaLinkService } from '../replica-link/replica-link-service.ts';
import type { RoomViewAudience } from './room-view-audience.ts';
import type { RoomViewingReader } from './room-viewing-reader.ts';

/** How many views one viewing takes at one process: this many at once, and then this many a second. */
const VIEWS_PER_SECOND = 10;

/** The viewings whose views are counted, and whose newest one is known, at once. */
const COUNTED_VIEWINGS = 4_096;

const ROOM_VIEW_NOTICE = 'room-view';

export namespace RoomViewRelay {
    export interface Dependencies {
        readonly reader: Pick<RoomViewingReader, 'readRecent' | 'isOpen'>;
        readonly audience: Pick<RoomViewAudience, 'show'>;
        readonly links: Pick<ReplicaLinkService, 'sendReplaceableNotice' | 'onNoticeDo'>;
        readonly nowEpochMs: () => number;
    }
}

/** Takes the view that a player sent in the room and hands it to the viewers, here and at the other processes. */
export class RoomViewRelay {
    private readonly dependencies: RoomViewRelay.Dependencies;
    private readonly limiter = new KeyedRateLimiter({
        refillWindowMs: 1_000,
        burst: VIEWS_PER_SECOND,
        maxKeys: COUNTED_VIEWINGS
    });
    /** The arrival number of the newest view that each viewing showed. The viewing that is quiet longest is dropped first. */
    private readonly shownArrivals = new LatestRepository<string, number>({ maxEntries: COUNTED_VIEWINGS });
    private arrivals = 0;

    constructor(dependencies: RoomViewRelay.Dependencies) {
        this.dependencies = dependencies;
        dependencies.links.onNoticeDo((notice) => this.acceptLinked(notice));
    }

    /** A message of the room's view topic, which the server admitted as its sender's. What may not be shown is dropped. */
    async acceptSent(message: ALMessage, payload: object): Promise<void> {
        const arrival = ++this.arrivals;
        const roomRef = readALTargetGroupRef(message);
        const roomView = toRoomView(payload);
        const viewingId = roomRef && roomView && await this.readViewingId(roomRef, message.id.senderId, roomView);
        if (
            !roomView || !viewingId || this.isOutrun(viewingId, arrival) ||
            !this.limiter.allowAt(viewingId, this.dependencies.nowEpochMs(), 1)
        ) {
            return;
        }
        this.shownArrivals.delete(viewingId);
        this.shownArrivals.set(viewingId, arrival);
        const { audience, links } = this.dependencies;
        audience.show(viewingId, roomView.view);
        links.sendReplaceableNotice({ kind: ROOM_VIEW_NOTICE, viewingId, view: roomView.view }, viewingId);
    }

    /** Whether a view that arrived later is shown already, because this one had to wait for a read of the room. */
    private isOutrun(viewingId: string, arrival: number): boolean {
        return (this.shownArrivals.read(viewingId) ?? 0) > arrival;
    }

    /** The id of the open viewing that this view belongs to, when a present player of the room sent it. */
    private async readViewingId(
        roomRef: GroupRef,
        sessionId: string,
        { subjectId }: RoomView
    ): Promise<string | undefined> {
        const { reader, nowEpochMs } = this.dependencies;
        // The reader reports a read that fails. A view that cannot be checked is not shown.
        const room = await reader.readRecent(roomRef).catch(() => null);
        const member = resolveActiveGroupSessionMember(room?.snapshot, sessionId, nowEpochMs());
        const isShown = room !== null && member !== undefined && room.viewing?.subjectId === subjectId &&
            isPresentRoomPlayer(room.snapshot, { roomRef, principalId: member.principalId, sessionId }, nowEpochMs()) &&
            reader.isOpen(room);
        return isShown ? room.viewing?.viewingId : undefined;
    }

    /** The process that sent it checked the view, and the link proves which process that is. */
    private acceptLinked({ notice }: ReplicaLinkReceivedNotice): void {
        if (notice.kind === ROOM_VIEW_NOTICE && typeof notice.viewingId === 'string' && isApiJsonObject(notice.view)) {
            this.dependencies.audience.show(notice.viewingId, notice.view);
        }
    }
}

function toRoomView(payload: object): RoomView | null {
    try {
        return decodeRoomView(payload);
    }
    catch {
        return null;
    }
}
