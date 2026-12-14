import { GRID_SIZE } from '../drawing/extrusion.ts';
import type { RoomIdentity } from './connect-room.ts';
import type { RoomLink } from './room-link.ts';
import type { annotations, Phrase, Signal } from './room-protocol.ts';

export class RoomSignals {
    private readonly identity: RoomIdentity;
    private readonly link: RoomLink;
    private readonly changed: () => void;
    private readonly cooldown = new Map<string, number>();
    private until = 0;
    latest?: Extract<Signal, { kind: 'announcement'; }>;
    marking?: typeof annotations[number];
    markerCell = 0;
    constructor(identity: RoomIdentity, link: RoomLink, changed: () => void) {
        this.identity = identity;
        this.link = link;
        this.changed = changed;
    }
    mark(phrase?: typeof annotations[number]) {
        this.marking = phrase;
        this.markerCell = GRID_SIZE / 2 * (GRID_SIZE + 1);
        this.changed();
    }
    moveMarker(key: string) {
        const x = this.markerCell % GRID_SIZE, y = Math.floor(this.markerCell / GRID_SIZE);
        const dx = Number(key === 'ArrowRight') - Number(key === 'ArrowLeft');
        const dy = Number(key === 'ArrowDown') - Number(key === 'ArrowUp');
        if (x + dx >= 0 && x + dx < GRID_SIZE && y + dy >= 0 && y + dy < GRID_SIZE) {
            this.markerCell += dx + dy * GRID_SIZE;
            this.changed();
        }
    }
    dismiss() {
        this.latest = undefined;
        this.changed();
    }
    send(round: number, phrase: Phrase, cell = -1) {
        const { own, director } = this.identity;
        const note = { kind: 'quick', round, phrase, cell } as const;
        this.marking = undefined;
        if (own === director) {
            this.relay(own, note);
        }
        else {
            void this.link.send(note, director).catch(() => {/* A late retry would point to a stale drawing. */});
        }
        this.changed();
    }
    relay(sender: string, note: Extract<Signal, { kind: 'quick'; }>) {
        const now = performance.now();
        if ((this.cooldown.get(sender) ?? 0) > now) {
            return;
        }
        this.cooldown.set(sender, now + 1000);
        const announced = { ...note, kind: 'announcement' as const, sender };
        this.display(announced);
        void this.link.send(announced).catch(() => {/* Transient messages expire locally. */});
    }
    display(note: Extract<Signal, { kind: 'announcement'; }>) {
        this.latest = note;
        this.until = performance.now() + 12000;
        this.changed();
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
