import { toViewResyncMessage } from '@shared-server/rallar-system/websocket/to-view-resync-message.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALControlTypeId } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { parseALWireText } from '@shared/al-contracts/wire-form/parse-al-wire-text.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { validateJsonMessageSize } from '@shared/api/json-message-validation.ts';
import { resolveRoomGuestSeat, type RoomGuestRequest } from '@shared/api/room-guests/room-guest-seat.ts';
import { onGroupStateSnapshotChange } from '@shared/repository/group-state-snapshots-repository.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';
import { RoomGuestDeliveryControls } from './room-guest-delivery-controls.ts';
import { allowsGuestRoomFrame } from './room-guest-frame-policy.ts';

const RECONCILE_MS = 2_000;
/** While the checks stay slow, a guest who misses frames is asked to read again once in this time. */
const LONGEST_MISSED_MS = 30_000;
const ROOM_SNAPSHOT_READ = 'room-snapshot';

function readFrame(value: string): ALMessage | undefined {
    if (validateJsonMessageSize(value, AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes).left) {
        return undefined;
    }
    try {
        return decodeALMessageValue(parseALWireText(value)).right;
    }
    catch {
        return undefined;
    }
}

export namespace RoomGuestSocket {
    export interface Input {
        readonly guest: RoomGuestRequest;
        readonly readSnapshot: (room: GroupRef) => Promise<GroupSnapshot | undefined>;
        readonly now: () => number;
        readonly serverPeerId: string;
    }
}

/**
 * Room updates invalidate outgoing authority immediately. Missed notifications are bounded by a durable refresh. While
 * the room cannot be checked in time, the guest receives nothing; once checks come in time again, it is asked to read
 * again what it missed.
 */
export class RoomGuestSocket {
    /** The room as last known, which counts as checked only until `RECONCILE_MS` after `checkedAt`. */
    private snapshot: GroupSnapshot | undefined;
    private checkedAt = -Infinity;
    private revision = 0;
    private closed = false;
    private stopWatching: (() => void) | undefined;
    private timer: ReturnType<typeof setInterval> | undefined;
    private socket: ConnectionContext.Socket | undefined;
    private sendToGuest: ((message: ALMessage) => boolean) | undefined;
    /** When the guest missed the first frame that no resync has covered yet. */
    private missedSince: number | undefined;

    /** One durable read per socket; each flight answers the room revision it began at. */
    private readonly reads = new SingleFlight<typeof ROOM_SNAPSHOT_READ, number>();
    private readonly controls: RoomGuestDeliveryControls;
    private readonly guest: RoomGuestRequest;
    private readonly readSnapshot: RoomGuestSocket.Input['readSnapshot'];
    private readonly now: () => number;
    private readonly serverPeerId: string;

    constructor({ guest, readSnapshot, now, serverPeerId }: RoomGuestSocket.Input) {
        this.controls = new RoomGuestDeliveryControls(serverPeerId, guest);
        this.guest = guest;
        this.readSnapshot = readSnapshot;
        this.now = now;
        this.serverPeerId = serverPeerId;
    }

    async authorizeUpgrade(): Promise<boolean> {
        await this.refresh();
        return this.isLive();
    }

    /** `sendToGuest` sends a message of the server over the wrapped socket, and answers whether it was sent. */
    wrap(
        socket: ConnectionContext.Socket,
        sendToGuest: (message: ALMessage) => boolean
    ): ConnectionContext.Socket {
        this.socket = socket;
        this.sendToGuest = sendToGuest;
        this.stopWatching = onGroupStateSnapshotChange((change) => {
            if (!isSameGroupRef(change.groupRef, this.guest.roomRef)) {
                return;
            }
            this.revision++;
            if (change.snapshot && !this.seats(change.snapshot)) {
                this.snapshot = undefined;
                this.socket?.close(1008, 'Guest membership ended');
            }
            else if (change.snapshot) {
                this.snapshot = change.snapshot;
            }
            else {
                this.checkedAt = -Infinity;
            }
            void this.refresh();
        });
        this.timer = setInterval(() => void this.refresh(), RECONCILE_MS / 2);
        return {
            get readyState() {
                return socket.readyState;
            },
            close: (code, reason) => socket.close(code, reason),
            acceptsOutbound: (text) => {
                const frame = readFrame(text);
                return frame !== undefined && this.permits(frame, 'outbound');
            },
            send: (text) => {
                const frame = readFrame(text);
                if (!frame || !this.permits(frame, 'outbound')) {
                    return 0;
                }
                const written = socket.send(text);
                if (written !== 0) {
                    this.controls.remember('outbound', frame);
                }
                return written;
            },
            acceptsInbound: (message) => this.allowsInbound(message)
        };
    }

    async allowsInbound(message: ALMessage): Promise<boolean> {
        if (!this.isLive()) {
            await this.refresh();
        }
        if (!this.permits(message, 'inbound')) {
            return false;
        }
        this.controls.remember('inbound', message);
        return true;
    }

    close(): void {
        this.closed = true;
        this.revision++;
        this.snapshot = undefined;
        if (this.timer !== undefined) {
            clearInterval(this.timer);
        }
        this.stopWatching?.();
        this.socket = undefined;
    }

    /** A frame held back only because the last check is too old is one that the guest missed. */
    private permits(frame: ALMessage, direction: 'inbound' | 'outbound'): boolean {
        if (!this.snapshot || !this.isForGuest(this.snapshot, frame, direction)) {
            return false;
        }
        const isLive = this.isLive();
        if (!isLive && direction === 'outbound') {
            this.missedSince ??= this.now();
        }
        return isLive;
    }

    private isForGuest(snapshot: GroupSnapshot, frame: ALMessage, direction: 'inbound' | 'outbound'): boolean {
        return isALControlTypeId(frame.payload.typeId)
            ? this.controls.permits(frame, direction)
            : allowsGuestRoomFrame(frame, { direction, guest: this.guest, snapshot, now: this.now() });
    }

    private isLive(): boolean {
        return this.snapshot !== undefined && this.now() - this.checkedAt < RECONCILE_MS && this.seats(this.snapshot);
    }

    private seats(snapshot: GroupSnapshot): boolean {
        return resolveRoomGuestSeat(this.guest, snapshot, this.now()) !== 'expired';
    }

    /**
     * Settles once a read that began after the latest room change has settled. Callers that wake from the same stale
     * read join one follow-up read, because the settled flight is forgotten before any caller resumes.
     */
    private async refresh(): Promise<void> {
        let readRevision = await this.reads.run(ROOM_SNAPSHOT_READ, () => this.readAuthorization());
        while (!this.closed && readRevision !== this.revision) {
            readRevision = await this.reads.run(ROOM_SNAPSHOT_READ, () => this.readAuthorization());
        }
    }

    /** Answers the room revision the read began at; a read from an older revision changes nothing. */
    private async readAuthorization(): Promise<number> {
        const revision = this.revision;
        const startedAt = this.now();
        let snapshot: GroupSnapshot | undefined;
        try {
            snapshot = await this.readSnapshot(this.guest.roomRef);
        }
        catch {
            // A failed read says nothing about the seat: the cached authorization ages out and the next refresh retries.
            return revision;
        }
        if (revision !== this.revision) {
            return revision;
        }
        if (!snapshot || !this.seats(snapshot)) {
            this.snapshot = undefined;
            this.socket?.close(1008, 'Guest room access ended');
            return revision;
        }
        const cameInTime = this.isLive();
        this.snapshot = snapshot;
        this.checkedAt = startedAt;
        this.repairMissedFrames(cameInTime);
        return revision;
    }

    /**
     * One resync covers everything missed, so it waits until the slow checks are over, which a check shows that came
     * before the last one was too old. It stays owed while the guest cannot receive it.
     */
    private repairMissedFrames(cameInTime: boolean): void {
        if (this.missedSince === undefined || !cameInTime && this.now() - this.missedSince < LONGEST_MISSED_MS) {
            return;
        }
        const isSent = this.sendToGuest?.(toViewResyncMessage({
            messageId: crypto.randomUUID(),
            serverPeerId: this.serverPeerId,
            createdAtEpochMs: this.now()
        }));
        if (isSent) {
            this.missedSince = undefined;
        }
    }
}
