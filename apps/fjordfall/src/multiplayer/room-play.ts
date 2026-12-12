import { computeCadenceBoundaryAtMs, isCadenceDue } from '@shared/resilience/timing/cadence.ts';

import { step } from '../play/participant.ts';
import {
    idleInput,
    SoloPlay,
    type PlayFrame,
    type PlayInput
} from '../play/solo-play.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { RoomIdentity } from './connect-room.ts';
import type { RoomLink } from './room-link.ts';
import {
    maxGuests,
    maxSounds,
    type Command,
    type Signal
} from './room-protocol.ts';

const cadenceMs = 50;
const controlsExpireMs = 250;
const sessionExpireMs = 2500;

class RemotePlayer {
    lastSeen = 0;
    private lastMove = -Infinity;
    private nextActionAtMs = 0;
    private lastAction = -1;
    private movement: PlayInput = idleInput;
    private lookX = 0;
    private lookY = 0;
    readonly actions: Extract<Command, { kind: 'action'; }>[] = [];

    move(data: Extract<Signal, { kind: 'move'; }>, nowMs: number) {
        this.lastMove = nowMs;
        this.lastSeen = nowMs;
        // Cumulative pointer travel survives replacement of an intermediate live sample.
        this.movement = {
            ...idleInput,
            aspect: data.aspect,
            move: data.move,
            strafe: data.strafe,
            turn: data.turn,
            lookX: this.movement.lookX + data.lookX - this.lookX,
            lookY: this.movement.lookY + data.lookY - this.lookY
        };
        this.lookX = data.lookX;
        this.lookY = data.lookY;
    }

    recordAction(data: Extract<Command, { kind: 'action'; }>, nowMs: number) {
        if (data.seq <= this.lastAction) {
            return;
        }
        this.lastAction = data.seq;
        this.lastSeen = nowMs;
        if (this.actions.length < 8) {
            this.actions.push(data);
        }
    }

    sample(nowMs: number): PlayInput {
        if (nowMs - this.lastMove > controlsExpireMs) {
            this.movement = { ...idleInput, aspect: this.movement.aspect };
        }

        const movement = this.movement;
        this.movement = { ...movement, lookX: 0, lookY: 0 };
        // Repeated edges cannot occupy the same simulation tick.
        if (nowMs < this.nextActionAtMs) {
            return movement;
        }
        const action = this.actions.shift();
        if (!action) {
            return movement;
        }
        this.nextActionAtMs = computeCadenceBoundaryAtMs({ lastAtMs: nowMs, cadenceMs: step * 1000 });
        const { aspect, interact, lights, honk } = action;
        return { ...movement, aspect, interact, lights, honk };
    }
}

export namespace RoomPlay {
    export interface Link {
        send(data: Signal, to?: string): Promise<void | Awaited<ReturnType<RoomLink['send']>>>;
        command: RoomLink['command'];
    }
    export interface Options {
        readonly round: number;
        readonly link: Link;
    }
}

export class RoomPlay {
    private readonly identity: RoomIdentity;
    private readonly round: number;
    private readonly link: RoomPlay.Link;
    private readonly simulation: SoloPlay | undefined;
    private readonly guests = new Map<string, RemotePlayer>();
    private readonly departed = new Set<string>();
    private nowMs = 0;
    private boundaryAtMs = 0;
    private lastFrameAtMs = -Infinity;
    private latest: PlayFrame | undefined;
    private sounds: PlayFrame['sounds'] = [];
    private seq = 0;
    private lookX = 0;
    private lookY = 0;
    private issue = '';
    private issueUntil = 0;

    constructor(world: FjordWorld, identity: RoomIdentity, options: RoomPlay.Options) {
        this.identity = identity;
        this.round = options.round;
        this.link = options.link;
        this.simulation = identity.own === identity.director ? new SoloPlay(world) : undefined;
    }

    advance(elapsed: number, input: PlayInput): PlayFrame | undefined {
        this.nowMs += elapsed * 1000;
        if (this.nowMs >= this.issueUntil) {
            this.issue = '';
        }
        const due = isCadenceDue({ nowMs: this.nowMs, boundaryAtMs: this.boundaryAtMs, cadenceMs });
        if (due) {
            this.boundaryAtMs = computeCadenceBoundaryAtMs({ lastAtMs: this.nowMs, cadenceMs });
        }
        if (!this.simulation) {
            return this.advanceGuest(input, due);
        }

        const frames = this.simulation.advanceRoom(elapsed, this.samplePlayers(input));
        const own = frames.get(this.identity.own)!;
        this.sounds = this.sounds.concat(own.sounds).slice(-maxSounds);
        if (due) {
            for (const [sender, frame] of frames) {
                if (sender !== this.identity.own) {
                    void this.publish(
                        { kind: 'frame', round: this.round, frame: { ...frame, sounds: this.sounds } },
                        sender
                    );
                }
            }
            this.sounds = [];
        }
        return this.issue ? { ...own, message: this.issue } : own;
    }

    signal(sender: string, data: Signal) {
        if (data.kind === 'move' && this.simulation && data.round === this.round) {
            this.guest(sender)?.move(data, this.nowMs);
        }
        if (
            data.kind === 'frame' && !this.simulation && data.round === this.round && sender === this.identity.director
        ) {
            this.latest = data.frame;
            this.lastFrameAtMs = this.nowMs;
            this.sounds = this.sounds.concat(data.frame.sounds).slice(-maxSounds);
        }
    }

    command(sender: string, data: Command) {
        if (!this.simulation || data.kind === 'edit' || data.round !== this.round) {
            return;
        }
        if (data.kind === 'depart') {
            this.guests.delete(sender);
            this.departed.add(sender);
            return;
        }
        this.guest(sender)?.recordAction(data, this.nowMs);
    }

    private samplePlayers(input: PlayInput) {
        const inputs = new Map([[this.identity.own, input]]);
        for (const [sender, guest] of this.guests) {
            if (this.nowMs - guest.lastSeen > sessionExpireMs || inputs.size > maxGuests) {
                guest.actions.length = 0;
                continue;
            }
            inputs.set(sender, guest.sample(this.nowMs));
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
                { kind: 'move', round: this.round, aspect, move, turn, strafe, lookX: this.lookX, lookY: this.lookY },
                this.identity.director
            );
        }
        if (honk || lights || interact) {
            void this.sendAction({
                kind: 'action',
                round: this.round,
                aspect,
                seq: ++this.seq,
                honk,
                lights,
                interact
            });
        }
        if (!this.latest || this.nowMs - this.lastFrameAtMs > sessionExpireMs) {
            this.sounds = [];
            return;
        }
        const frame = { ...this.latest, sounds: this.sounds, message: this.issue || this.latest.message };
        this.sounds = [];
        return frame;
    }

    private hint(message: string) {
        this.issue = message;
        this.issueUntil = this.nowMs + 1500;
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
