import { type FaceMarker, type Signal } from '../channels/room-protocol.ts';
import type { PointerVisibility } from './pointer-visibility.ts';
import type { ActivePointer, RoomPointers } from './room-pointers.ts';

export class PointerRelay {
    private readonly recipients = new Set<string>();
    private readonly room: RoomPointers.Dependencies;
    private readonly visibility: PointerVisibility;
    constructor(room: RoomPointers.Dependencies, visibility: PointerVisibility) {
        this.room = room;
        this.visibility = visibility;
    }
    get pending() {
        return this.recipients.size > 0;
    }
    clear() {
        this.recipients.clear();
    }
    permissionsChanged() {
        for (const viewer of this.recipients) {
            if (!this.room.access.members.has(viewer)) {
                this.recipients.delete(viewer);
            }
        }
    }
    relay(
        peers: ReadonlyMap<string, ActivePointer>,
        publish: (data: Extract<Signal, { kind: 'cursor'; }>, viewer: string) => void
    ) {
        const { access, document, identity } = this.room;
        if (!this.room.available() || !document.head) {
            return;
        }
        for (const viewer of access.members.keys()) {
            if (viewer === identity.own) {
                continue;
            }
            const markers: FaceMarker[] = [];
            for (const { position } of peers.values()) {
                if ('hit' in position && position.artist !== viewer && this.visibility.allowed(viewer, position.hit)) {
                    markers.push(position);
                }
            }
            if (!markers.length && !this.recipients.delete(viewer)) {
                continue;
            }
            if (markers.length) {
                this.recipients.add(viewer);
            }
            publish(
                { kind: 'cursor', round: this.room.round(), revision: document.head.revision, markers },
                viewer
            );
        }
    }
}
