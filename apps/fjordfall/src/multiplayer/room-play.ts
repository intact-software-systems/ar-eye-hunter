import { computeCadenceBoundaryAtMs, isCadenceDue } from '@shared/resilience/timing/cadence.ts';

import {
    idleInput,
    SoloPlay,
    type PlayFrame,
    type PlayInput
} from '../play/solo-play.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { RoomLink } from './channels/room-link.ts';
import { maxSounds, type Command, type Signal } from './channels/room-protocol.ts';
import type { RoomIdentity } from './connect-room.ts';
import type { HostPermissions } from './host-permissions.ts';
import { FrameStream } from './simulation/frame-stream.ts';
import { recoverFrame } from './simulation/pose-stream.ts';
import { RemotePlayers, sessionExpireMs } from './simulation/remote-players.ts';

const cadenceMs = 50;

interface PendingSound {
    readonly sound: PlayFrame['sounds'][number];
    readonly receivedAtMs: number;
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
    private readonly sharedBuild = Promise.withResolvers<void>();
    readonly builtTogether = this.sharedBuild.promise;
    private reportedBuild = false;
    private readonly stream: FrameStream;
    private readonly players: RemotePlayers;
    private paused = false;
    private readonly identity: RoomIdentity;
    private readonly round: number;
    private readonly link: RoomPlay.Link;
    private readonly simulation: SoloPlay | undefined;

    // Render time paces simulation and publication. Network data ages even between renders.
    private elapsedMs = 0;
    private boundaryAtMs = 0;
    private lastFrameAtMs = -Infinity;
    private latest: PlayFrame | undefined;
    private pendingSounds: PendingSound[] = [];
    private seq = 0;
    private lookX = 0;
    private lookY = 0;
    private lastIdle = -Infinity;
    private lastAspect = 0;
    private issue = '';
    private issueUntil = 0;

    constructor(world: FjordWorld, identity: RoomIdentity, options: RoomPlay.Options) {
        this.identity = identity;
        this.round = options.round;
        this.stream = new FrameStream(identity, options.round);
        this.link = options.link;
        this.simulation = identity.own === identity.director ? new SoloPlay(world) : undefined;
        if (this.simulation) {
            this.simulation.access = options.access;
        }
        this.players = new RemotePlayers(identity, options.capacity ?? 4, this.simulation);
    }

    meetingPoint(id: string) {
        if (this.players.departed.has(id)) {
            return;
        }
        return this.simulation?.meetingPoint(id);
    }
    pause(value: boolean) {
        this.paused = value;
        this.players.clear();

        this.pendingSounds = [];
    }
    advance(elapsed: number, input: PlayInput): PlayFrame | undefined {
        this.elapsedMs += elapsed * 1000;
        if (this.paused) {
            elapsed = 0;
            input = idleInput;
        }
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

        const frames = this.simulation.advanceRoom(elapsed, this.players.playerInputs(input));
        if (!this.reportedBuild && this.simulation.builtTogether(this.identity.own)) {
            this.reportedBuild = true;
            this.sharedBuild.resolve();
        }
        const own = frames.get(this.identity.own)!;
        this.queueSounds(own.sounds);
        if (due) {
            this.stream.publish(frames, this.takeSounds(), (signal, to) => void this.publish(signal, to));
        }
        return this.issue ? { ...own, message: this.issue } : own;
    }

    signal(sender: string, data: Signal) {
        if (data.kind === 'move' && this.simulation && data.round === this.round) {
            this.players.guest(sender)?.move(data, performance.now());
        }
        if (
            data.kind === 'snapshot' && !this.simulation && data.round === this.round &&
            sender === this.identity.director
        ) {
            const view = data.views.find((candidate) => candidate.id === this.identity.own);
            if (!view) {
                return;
            }
            const { tick, poses, sounds } = data;
            const players = data.players.filter((player) => player.id !== this.identity.own);
            const next = recoverFrame(this.latest, { ...view, tick, poses, sounds, players }, data.retained);
            if (!next) {
                return;
            }
            this.latest = next;
            this.lastFrameAtMs = performance.now();
            this.queueSounds(sounds);
        }
        if (
            data.kind === 'frame' && !this.simulation && data.round === this.round && sender === this.identity.director
        ) {
            const next = recoverFrame(this.latest, data.frame, data.retained);
            if (!next) {
                return;
            }
            this.latest = next;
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
            (this.paused && data.kind !== 'depart') || !this.simulation || data.kind === 'chunk' ||
            data.kind === 'edit' || data.kind === 'lease' ||
            data.round !== this.round
        ) {
            return;
        }
        if (data.kind === 'depart') {
            this.players.depart(sender);

            return;
        }
        this.players.guest(sender)?.recordAction(data, performance.now());
    }

    private advanceGuest(input: PlayInput, due: boolean) {
        this.lookX += input.lookX;
        this.lookY += input.lookY;
        const { aspect, move, turn, strafe, honk, lights, interact } = input;
        const moving = move || turn || strafe || input.lift || input.lookX || input.lookY;
        if (moving) {
            this.lastIdle = -Infinity;
        }
        if (due && (moving || aspect !== this.lastAspect || this.elapsedMs - this.lastIdle >= 350)) {
            this.lastAspect = aspect;
            if (!moving) {
                this.lastIdle = this.elapsedMs;
            }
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

    private async publish(data: Signal, to?: string) {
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
