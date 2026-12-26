import { GRID_SIZE } from '../../drawing/extrusion.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import type { RoomIdentity } from '../connect-room.ts';
import type { RoomLink } from './room-link.ts';
import type { annotations, Phrase, Signal } from './room-protocol.ts';

interface Room {
    readonly identity: RoomIdentity;
    readonly link: RoomLink;
    changed(): void;
    meetingPoint(id: string): GroundPoint | undefined;
}
export class RoomSignals {
    private readonly room: Room;
    private readonly cooldown = new Map<string, number>();
    private until = 0;
    latest?: Extract<Signal, { kind: 'announcement'; }>;
    marking?: typeof annotations[number];
    markerCell = 0;
    constructor(room: Room) {
        this.room = room;
    }
    mark(phrase?: typeof annotations[number]) {
        this.marking = phrase;
        this.markerCell = GRID_SIZE / 2 * (GRID_SIZE + 1);
        this.room.changed();
    }
    moveMarker(key: string) {
        const x = this.markerCell % GRID_SIZE, y = Math.floor(this.markerCell / GRID_SIZE);
        const dx = Number(key === 'ArrowRight') - Number(key === 'ArrowLeft');
        const dy = Number(key === 'ArrowDown') - Number(key === 'ArrowUp');
        if (x + dx >= 0 && x + dx < GRID_SIZE && y + dy >= 0 && y + dy < GRID_SIZE) {
            this.markerCell += dx + dy * GRID_SIZE;
            this.room.changed();
        }
    }
    dismiss() {
        this.latest = undefined;
        this.room.changed();
    }
    send(round: number, phrase: Phrase | 'Meet here', cell = -1) {
        const { own, director } = this.room.identity;
        const note = { kind: 'quick', round, phrase, cell } as const;
        this.marking = undefined;
        if (own === director) {
            this.relay(own, note);
        }
        else {
            void this.room.link.send(note, director).catch(() => {/* A late retry would point to a stale drawing. */});
        }
        this.room.changed();
    }
    relay(sender: string, note: Extract<Signal, { kind: 'quick'; }>) {
        const now = performance.now();
        if ((this.cooldown.get(sender) ?? 0) > now) {
            return;
        }
        const { phrase, round, cell } = note;
        const info = { kind: 'announcement' as const, sender, round, cell };
        const point = phrase === 'Meet here' ? this.room.meetingPoint(sender) : undefined;
        const announced = phrase === 'Meet here'
            ? point && { ...info, phrase: 'Meet here' as const, point }
            : { ...info, phrase };
        if (!announced) {
            return;
        }
        this.cooldown.set(sender, now + 1000);
        this.display(announced);
        void this.room.link.send(announced).catch(() => {/* Transient messages expire locally. */});
    }
    display(note: Extract<Signal, { kind: 'announcement'; }>) {
        this.latest = note;
        this.until = performance.now() + 12000;
        this.room.changed();
    }
    expire(now: number) {
        for (const [id, deadline] of this.cooldown) {
            if (deadline <= now) {
                this.cooldown.delete(id);
            }
        }
        if (this.latest && this.until <= now) {
            this.dismiss();
        }
    }
    clear() {
        this.marking = undefined;
        this.latest = undefined;
        this.cooldown.clear();
    }
}
