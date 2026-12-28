import { idleInput, SoloPlay, type PlayInput, type TickInput } from '../../play/solo-play.ts';
import { type Command, type Signal } from '../channels/room-protocol.ts';
import type { RoomIdentity } from '../connect-room.ts';

const controlsExpireMs = 250;
export const sessionExpireMs = 2500;

interface QueuedAction {
    readonly data: Extract<Command, { kind: 'action'; }>;
    readonly receivedAtMs: number;
}
class RemotePlayer implements TickInput {
    private spectating = false;
    syncRole(spectating: boolean) {
        if (this.spectating !== spectating) {
            this.clear();
            this.spectating = spectating;
        }
    }
    lastSeen = 0;
    private lastMove = -Infinity;
    private lastAction = -1;
    private movement: PlayInput = idleInput;
    private lookX = 0;
    private lookY = 0;
    readonly actions: QueuedAction[] = [];

    move(data: Extract<Signal, { kind: 'move'; }>, nowMs: number) {
        const previous = this.movementAt(nowMs);
        this.lastMove = nowMs;
        this.lastSeen = nowMs;
        // Cumulative pointer travel survives replacement of an intermediate live sample.
        this.movement = {
            ...idleInput,
            aspect: data.aspect,
            move: data.move,
            strafe: data.strafe,
            lift: data.lift,
            turn: data.turn,
            lookX: previous.lookX + data.lookX - this.lookX,
            lookY: previous.lookY + data.lookY - this.lookY
        };
        this.lookX = data.lookX;
        this.lookY = data.lookY;
    }

    clear() {
        this.actions.length = 0;
        this.movement = idleInput;
    }
    recordAction(data: QueuedAction['data'], nowMs: number) {
        if (data.seq <= this.lastAction) {
            return;
        }
        this.lastAction = data.seq;
        this.lastSeen = nowMs;
        this.expireActions(nowMs);
        if (this.actions.length < 8) {
            this.actions.push({ data, receivedAtMs: nowMs });
        }
    }

    private expireActions(nowMs: number) {
        while (this.actions.length && nowMs - this.actions[0].receivedAtMs > sessionExpireMs) {
            this.actions.shift();
        }
    }

    private movementAt(nowMs: number): PlayInput {
        return nowMs - this.lastMove > controlsExpireMs
            ? { ...idleInput, aspect: this.movement.aspect }
            : this.movement;
    }

    get aspect() {
        return this.movement.aspect;
    }

    sample(): PlayInput {
        const nowMs = performance.now();
        const movement = this.movementAt(nowMs);
        this.movement = { ...movement, lookX: 0, lookY: 0 };
        this.expireActions(nowMs);
        const action = this.actions.shift();
        if (!action) {
            return movement;
        }
        const { aspect, interact, lights, honk } = action.data;
        return { ...movement, aspect, interact, lights, honk, camera: action.data.camera };
    }
}

export class RemotePlayers {
    private readonly capacity: number;
    private readonly identity: RoomIdentity;
    private readonly simulation: SoloPlay | undefined;
    private readonly guests = new Map<string, RemotePlayer>();
    readonly departed = new Set<string>();
    constructor(identity: RoomIdentity, capacity: number, simulation: SoloPlay | undefined) {
        this.identity = identity;
        this.capacity = capacity;
        this.simulation = simulation;
    }
    clear() {
        for (const guest of this.guests.values()) {
            guest.clear();
        }
    }
    depart(sender: string) {
        this.guests.delete(sender);
        this.departed.add(sender);
    }
    playerInputs(input: PlayInput) {
        const inputs = new Map<string, PlayInput | TickInput>([[this.identity.own, input]]);
        const nowMs = performance.now();
        for (const [sender, guest] of this.guests) {
            const access = this.simulation?.access;
            if (access && !access.members.has(sender)) {
                this.guests.delete(sender);
                continue;
            }
            guest.syncRole(access?.members.get(sender)?.role === 'Spectator');
            if (nowMs - guest.lastSeen > sessionExpireMs || inputs.size >= this.capacity) {
                guest.actions.length = 0;
                continue;
            }
            inputs.set(sender, guest);
        }
        return inputs;
    }

    guest(sender: string) {
        if (sender === this.identity.own || this.departed.has(sender)) {
            return;
        }
        const existing = this.guests.get(sender);
        const spectating = this.simulation?.access?.members.get(sender)?.role === 'Spectator';
        if (existing) {
            existing.syncRole(spectating);
            return existing;
        }
        if (this.guests.size >= this.capacity - 1) {
            const stale = [...this.guests].find(([, guest]) => performance.now() - guest.lastSeen > sessionExpireMs);
            if (!stale) {
                return;
            }
            this.guests.delete(stale[0]);
        }
        const guest = new RemotePlayer();
        guest.syncRole(spectating);
        this.guests.set(sender, guest);
        return guest;
    }
}
