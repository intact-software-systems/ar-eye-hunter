import { FixedStepClock } from '@shared/resilience/timing/fixed-step-clock.ts';

import {
    SELF,
    type RuleAction,
    type sounds
} from '../rules/object-rule.ts';
import { RuleTimeline } from '../rules/rule-timeline.ts';
import type { FjordWorld, GroundPoint } from '../world/fjord-world.ts';
import { Participant, step } from './participant.ts';
import {
    blocksTransition,
    computePlaySpace,
    PlayObject,
    resolveSpawn
} from './play-space.ts';

export interface PlayInput {
    readonly aspect: number;
    readonly move: number;
    readonly turn: number;
    readonly strafe: number;
    readonly lookX: number;
    readonly lookY: number;
    readonly interact: boolean;
    readonly honk: boolean;
    readonly lights: boolean;
}

export interface TickInput {
    readonly aspect: number;
    sample(): PlayInput;
}

export const idleInput: PlayInput = {
    aspect: 16 / 9,
    move: 0,
    turn: 0,
    strafe: 0,
    lookX: 0,
    lookY: 0,
    interact: false,
    honk: false,
    lights: false
};

export interface PlayFrame {
    readonly players: readonly Avatar[];
    readonly camera: Camera;
    readonly poses: readonly Pose[];
    readonly occupied: string | undefined;
    readonly prompt: string;
    readonly speed: number;
    readonly sounds: readonly typeof sounds[number][];
    readonly message: string;
}

interface Camera extends GroundPoint {
    readonly y: number;
    readonly yaw: number;
    readonly pitch: number;
}
interface Pose extends GroundPoint {
    readonly id: string;
    readonly y: number;
    readonly yaw: number;
    readonly lit: boolean;
}

interface Avatar extends GroundPoint {
    readonly id: string;
    readonly yaw: number;
}

export class SoloPlay {
    // One nanosecond of tolerance keeps exact frame splits from losing a step to rounding.
    private readonly clock = new FixedStepClock({ stepSeconds: step, maxFrameSeconds: 5 * step }, -0.000001);
    private elapsedMs = 0;
    private readonly timeline = new RuleTimeline();
    private tick = 0;
    private readonly objects: PlayObject[];
    private readonly byId: Map<string, PlayObject>;

    private readonly players = new Map<string, Participant>();
    private pendingLookSeconds = 0;
    private cues: typeof sounds[number][] = [];

    private readonly previewId?: string;
    constructor(world: FjordWorld, previewId?: string) {
        this.previewId = previewId;
        this.clock.advance(0);
        this.objects = world.objects.map((item) => new PlayObject(item)).sort((a, b) => a.item.id < b.item.id ? -1 : 1);
        this.byId = new Map(this.objects.map((object) => [object.item.id, object]));
    }

    advance(elapsedSeconds: number, input: PlayInput): PlayFrame {
        const frames = this.advanceRoom(elapsedSeconds, new Map([['solo', input]]));
        return frames.get('solo')!;
    }

    advanceRoom(
        elapsedSeconds: number,
        inputs: ReadonlyMap<string, PlayInput | TickInput>
    ): ReadonlyMap<string, PlayFrame> {
        const players = this.syncParticipants(inputs);
        this.elapsedMs += elapsedSeconds * 1000;
        const frameSeconds = this.clock.advance(this.elapsedMs);
        this.cues = [];
        this.pendingLookSeconds += frameSeconds;
        while (this.clock.consumeStep()) {
            // Keep only the portion of this frame's pointer movement after the tick boundary.
            this.pendingLookSeconds = Math.max(0, this.pendingLookSeconds - step);
            const tail = frameSeconds > 0 ? this.pendingLookSeconds / frameSeconds : 0;
            this.tick++;
            for (const player of players) {
                player.move(inputs.get(player.id)!, tail, computePlaySpace(this.objects, players, player));
            }
            for (const player of players) {
                player.interactWith(computePlaySpace(this.objects, this.players.values()), this.tick);
            }
            this.timeline.beginTick(this.tick);
            for (const source of this.objects) {
                this.evaluate(source, players);
            }
            for (const player of players) {
                player.clearEdges();
            }
        }
        return this.frames(players);
    }

    private syncParticipants(inputs: ReadonlyMap<string, PlayInput | TickInput>) {
        const ids = [...inputs.keys()].sort();
        for (const id of this.players.keys()) {
            if (!inputs.has(id)) {
                this.players.delete(id);
            }
        }
        const players: Participant[] = [];
        for (const id of ids) {
            let player = this.players.get(id);
            if (!player) {
                player = new Participant(id, resolveSpawn(computePlaySpace(this.objects, this.players.values())));
                this.players.set(id, player);
                const preview = this.previewId && this.byId.get(this.previewId);
                if (
                    preview && preview.item.rules.some((rule) => rule.actions.some((action) => action.kind === 'Drive'))
                ) {
                    player.enter(preview, computePlaySpace(this.objects, this.players.values(), player), this.tick);
                }
            }
            players.push(player);
            const source = inputs.get(id)!;
            if ('sample' in source) {
                player.aspect = source.aspect;
            }
            else {
                player.collect(source);
            }
        }

        return players;
    }

    private evaluate(source: PlayObject, players: readonly Participant[]) {
        for (const player of players) {
            const events = player.events(source);
            if (events.Interact && players.some((other) => other.driver === source)) {
                player.hint('Someone else is driving ' + source.item.name + '.', this.tick);
                events.Interact = false;
            }
            for (
                const action of this.timeline.actions({ source, player, events, firstPlayer: player === players[0] })
            ) {
                this.apply(player, source, action);
            }
        }
    }

    private apply(player: Participant, source: PlayObject, action: RuleAction) {
        const target = action.target === SELF ? source : this.byId.get(action.target);
        if (!target) {
            return;
        }
        switch (action.kind) {
            case 'Drive':
                player.enter(target, computePlaySpace(this.objects, this.players.values(), player), this.tick);
                break;
            case 'Pick up':
            case 'Bounce':
            case 'Teleport':
            case 'Light up':
                this.performAbility(player, target, action.kind);
                break;
            case 'Start animation':
            case 'Stop animation':
                this.animate(target, action.name, action.kind === 'Start animation');
                break;
            case 'Give item':
                player.inventory.add(action.name);
                break;
            case 'Join team':
                player.team = action.name;
                break;
            case 'Set state':
                this.timeline.setState(target, action.name);
                break;
            case 'Add count':
                this.timeline.addCount(target, action.amount);
                break;
            case 'Open':
            case 'Close':
            case 'Toggle open':
                this.changeGate(player, target, action.kind === 'Toggle open' ? !target.open : action.kind === 'Open');
                break;
            case 'Play sound':
                this.cues.push(action.sound);
                break;
            case 'Flash lights':
                if (this.tick - target.flashTick >= 60) {
                    target.flashTick = this.tick;
                }
        }
    }
    private changeGate(player: Participant, target: PlayObject, open: boolean) {
        if (target.open === open) {
            return;
        }
        const space = computePlaySpace(this.objects, this.players.values());
        if (space.occupied.has(target)) {
            return;
        }
        if (blocksTransition(target, space)) {
            player.hint(
                'Move clear of ' + target.item.name + ' to ' + (target.open ? 'close' : 'open') + ' it.',
                this.tick
            );
            return;
        }
        target.open = open;
    }

    private frames(players: readonly Participant[]) {
        const space = computePlaySpace(this.objects, this.players.values());
        const poses = this.objects.map(({ box, elevation, item, flashTick }) => ({
            id: item.id,
            x: box.x,
            z: box.z,
            yaw: box.yaw,
            y: elevation,
            lit: this.tick - flashTick < 15
        }));
        const walkers = players.filter((player) => !player.driver).map(({ id, pedestrian, yaw }) => ({
            id,
            x: pedestrian.x,
            z: pedestrian.z,
            yaw
        }));
        const frames = new Map<string, PlayFrame>();
        for (const player of players) {
            frames.set(player.id, {
                ...player.view(space, this.tick),
                poses,
                sounds: this.cues,
                players: walkers.filter((walker) => walker.id !== player.id)
            });
        }
        return frames;
    }
}
