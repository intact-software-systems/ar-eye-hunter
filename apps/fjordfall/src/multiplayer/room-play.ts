import { computeCadenceBoundaryAtMs, isCadenceDue } from '@shared/resilience/timing/cadence.ts';
import type { HostPermissions } from './host-permissions.ts';

import {
    idleInput,
    SoloPlay,
    type PlayFrame,
    type PlayInput,
    type TickInput
} from '../play/solo-play.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { RoomIdentity } from './connect-room.ts';
import type { RoomLink } from './room-link.ts';
import {
    maxSounds,
    type Command,
    type Signal
} from './room-protocol.ts';

const cadenceMs = 50;
const controlsExpireMs = 250;
const sessionExpireMs = 2500;

interface QueuedAction {
    readonly data: Extract<Command, { kind: 'action'; }>;
    readonly receivedAtMs: number;
}

interface PendingSound {
    readonly sound: PlayFrame['sounds'][number];
    readonly receivedAtMs: number;
}

class RemotePlayer implements TickInput {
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

export namespace RoomPlay {
    export interface Link {
        send(data: Signal, to?: string): Promise<void | Awaited<ReturnType<RoomLink['send']>>>;
        command: RoomLink['command'];
    }
    export interface Options {
        readonly capacity?: number;
        readonly access?: HostPermissions;
        readonly round: number;
        readonly link: Link;
    }
}

export class RoomPlay {
    private readonly capacity: number;
    private paused = false;
    private readonly identity: RoomIdentity;
    private readonly round: number;
    private readonly link: RoomPlay.Link;
    private readonly simulation: SoloPlay | undefined;
    private readonly guests = new Map<string, RemotePlayer>();
    private readonly departed = new Set<string>();
    // Render time paces simulation and publication. Network data ages even between renders.
    private elapsedMs = 0;
    private boundaryAtMs = 0;
    private lastFrameAtMs = -Infinity;
    private latest: PlayFrame | undefined;
    private pendingSounds: PendingSound[] = [];
    private seq = 0;
    private lookX = 0;
    private lookY = 0;
    private issue = '';
    private issueUntil = 0;

    constructor(world: FjordWorld, identity: RoomIdentity, options: RoomPlay.Options) {
        this.capacity = options.capacity ?? 4;
        this.identity = identity;
        this.round = options.round;
        this.link = options.link;
        this.simulation = identity.own === identity.director ? new SoloPlay(world) : undefined;
        if (this.simulation) {
            this.simulation.access = options.access;
        }
    }

    pause(value: boolean) {
        this.paused = value;
        for (const guest of this.guests.values()) {
            guest.clear();
        }
        this.pendingSounds = [];
    }
    advance(elapsed: number, input: PlayInput): PlayFrame | undefined {
        if (this.paused) {
            elapsed = 0;
            input = idleInput;
        }
        this.elapsedMs += elapsed * 1000;
        if (this.elapsedMs >= this.issueUntil) {
            this.issue = '';
        }
        const due = isCadenceDue({ nowMs: this.elapsedMs, boundaryAtMs: this.boundaryAtMs, cadenceMs });
        if (due) {
            this.boundaryAtMs = computeCadenceBoundaryAtMs({ lastAtMs: this.elapsedMs, cadenceMs });
        }
        if (!this.simulation) {
            return this.advanceGuest(input, due);
        }

        const frames = this.simulation.advanceRoom(elapsed, this.playerInputs(input));
        const own = frames.get(this.identity.own)!;
        this.queueSounds(own.sounds);
        if (due) {
            const sounds = this.takeSounds();
            for (const [sender, frame] of frames) {
                if (sender !== this.identity.own) {
                    void this.publish(
                        { kind: 'frame', round: this.round, frame: { ...frame, sounds } },
                        sender
                    );
                }
            }
        }
        return this.issue ? { ...own, message: this.issue } : own;
    }

    signal(sender: string, data: Signal) {
        if (data.kind === 'move' && this.simulation && data.round === this.round) {
            this.guest(sender)?.move(data, performance.now());
        }
        if (
            data.kind === 'frame' && !this.simulation && data.round === this.round && sender === this.identity.director
        ) {
            this.latest = data.frame;
            this.lastFrameAtMs = performance.now();
            this.queueSounds(data.frame.sounds);
        }
    }

    private queueSounds(sounds: PlayFrame['sounds']) {
        const receivedAtMs = performance.now();
        for (const sound of sounds) {
            this.pendingSounds.push({ sound, receivedAtMs });
        }
        if (this.pendingSounds.length > maxSounds) {
            this.pendingSounds = this.pendingSounds.slice(-maxSounds);
        }
    }

    private takeSounds() {
        const nowMs = performance.now();
        const sounds = this.pendingSounds.filter((cue) => nowMs - cue.receivedAtMs <= sessionExpireMs)
            .map((cue) => cue.sound);
        this.pendingSounds = [];
        return sounds;
    }

    command(sender: string, data: Command) {
        if (
            this.paused || !this.simulation || data.kind === 'chunk' || data.kind === 'edit' ||
            data.round !== this.round
        ) {
            return;
        }
        if (data.kind === 'depart') {
            this.guests.delete(sender);
            this.departed.add(sender);
            return;
        }
        this.guest(sender)?.recordAction(data, performance.now());
    }

    private playerInputs(input: PlayInput) {
        const inputs = new Map<string, PlayInput | TickInput>([[this.identity.own, input]]);
        const nowMs = performance.now();
        for (const [sender, guest] of this.guests) {
            if (nowMs - guest.lastSeen > sessionExpireMs || inputs.size >= this.capacity) {
                guest.actions.length = 0;
                continue;
            }
            inputs.set(sender, guest);
        }
        return inputs;
    }

    private guest(sender: string) {
        if (sender === this.identity.own || this.departed.has(sender)) {
            return;
        }
        const existing = this.guests.get(sender);
        if (existing) {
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
        this.guests.set(sender, guest);
        return guest;
    }

    private advanceGuest(input: PlayInput, due: boolean) {
        this.lookX += input.lookX;
        this.lookY += input.lookY;
        const { aspect, move, turn, strafe, honk, lights, interact } = input;
        if (due) {
            void this.publish(
                {
                    kind: 'move',
                    lift: input.lift,
                    round: this.round,
                    aspect,
                    move,
                    turn,
                    strafe,
                    lookX: this.lookX,
                    lookY: this.lookY
                },
                this.identity.director
            );
        }
        if (honk || lights || interact || input.camera) {
            void this.sendAction({
                kind: 'action',
                camera: input.camera,
                round: this.round,
                aspect,
                seq: ++this.seq,
                honk,
                lights,
                interact
            });
        }
        const nowMs = performance.now();
        if (!this.latest || nowMs - this.lastFrameAtMs > sessionExpireMs) {
            this.pendingSounds = [];
            return;
        }
        return { ...this.latest, sounds: this.takeSounds(), message: this.issue || this.latest.message };
    }

    private hint(message: string) {
        this.issue = message;
        this.issueUntil = this.elapsedMs + 1500;
    }

    private async publish(data: Signal, to: string) {
        try {
            await this.link.send(data, to);
        }
        catch {
            this.hint('Could not send play updates.');
        }
    }

    private async sendAction(action: Command) {
        try {
            const result = await this.link.command(action);
            if (result.status === 'sent') {
                return;
            }
        }
        catch {
            this.hint('Could not send action.');
            return;
        }
        this.hint('Action refused. Try again.');
    }
}
