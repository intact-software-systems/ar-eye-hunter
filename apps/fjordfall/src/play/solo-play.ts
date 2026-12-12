import { FixedStepClock } from '@shared/resilience/timing/fixed-step-clock.ts';
import type { GameStatus } from '../games/game-definition.ts';
import { GameSession } from '../games/game-session.ts';
import type { HostPermissions } from '../multiplayer/host-permissions.ts';
import { groundLevel } from '../terrain/voxel-world.ts';
import { destinationFor } from './autonomy.ts';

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
    resolveExit,
    resolveSpawn,
    sweep
} from './play-space.ts';

export interface PlayInput {
    readonly lift?: number;
    readonly camera?: boolean;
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
    readonly game?: GameStatus;
    readonly tick: number;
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
    readonly rx: number;
    readonly rz: number;
    readonly animations: readonly { id: string; start: number; }[];
    readonly lit: boolean;
}

interface Avatar extends GroundPoint {
    readonly id: string;
    readonly yaw: number;
}

export class SoloPlay {
    access?: HostPermissions;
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

    private readonly spawn;
    private readonly game?: GameSession;
    private readonly terrain;
    private space(exclude?: Participant) {
        return {
            ...computePlaySpace(this.objects, this.players.values(), exclude),
            terrain: this.terrain,
            floor: exclude?.driver?.floor ?? exclude?.floor
        };
    }
    private readonly previewId?: string;
    private readonly cameraPreview: boolean;
    constructor(world: FjordWorld, previewId?: string, cameraPreview = false) {
        this.spawn = world.game?.spawn;
        if (world.game) {
            this.game = new GameSession(world.game);
        }
        this.terrain = world.terrain;
        this.cameraPreview = cameraPreview;
        this.previewId = previewId;
        this.clock.advance(0);
        this.objects = world.objects.map((item) => new PlayObject(item)).sort((a, b) => a.item.id < b.item.id ? -1 : 1);
        if (world.terrain) {
            for (const body of this.objects) {
                body.floor = groundLevel(world.terrain, body.box);
            }
        }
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
        const everyone = this.syncParticipants(inputs);
        const players = everyone.filter((player) => !player.spectating);
        this.elapsedMs += elapsedSeconds * 1000;
        const frameSeconds = this.clock.advance(this.elapsedMs);
        this.cues = [];
        this.pendingLookSeconds += frameSeconds;
        while (this.clock.consumeStep()) {
            // Keep only the portion of this frame's pointer movement after the tick boundary.
            this.pendingLookSeconds = Math.max(0, this.pendingLookSeconds - step);
            const tail = frameSeconds > 0 ? this.pendingLookSeconds / frameSeconds : 0;
            this.tick++;
            for (const player of everyone) {
                if (player.spectating) {
                    player.explore(inputs.get(player.id)!);
                }
            }
            for (const player of players) {
                player.move(inputs.get(player.id)!, tail, this.space(player));
            }
            for (const player of players) {
                player.interactWith(this.space(), this.tick);
            }
            this.moveObjects(players);
            this.game?.advance(this.tick, players, this.byId);
            this.timeline.beginTick(this.tick, players);
            for (const source of this.objects) {
                this.evaluate(source, players);
            }
            for (const player of players) {
                player.clearEdges();
            }
        }
        return this.frames(everyone);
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
                player = new Participant(id, resolveSpawn(this.space(), this.spawn));
                this.players.set(id, player);
                const preview = this.previewId && this.byId.get(this.previewId);
                if (
                    preview &&
                    (this.cameraPreview ||
                        preview.item.abilities?.enabled.some((name) =>
                            name === 'Fly' || name === 'Drive' || name === 'Float'
                        ))
                ) {
                    player.enter(preview, this.space(player), this.tick);
                    if (this.cameraPreview) {
                        player.thirdPerson = false;
                        player.mounted = true;
                    }
                }
            }
            const member = this.access?.members.get(id);
            player.spectating = member?.role === 'Spectator';
            if (member?.team) {
                player.team = member.team;
            }
            if (player.driver && this.access && !this.access.canDrive(id, player.driver.item.id)) {
                player.driver = undefined;
                player.thirdPerson = false;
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
            if (events.Interact) {
                for (const part of source.item.parts ?? []) {
                    if (part.ability === 'Interact' || part.ability === 'Light up') {
                        this.animate(source, part.id, !source.animations.has(part.id));
                    }
                }
            }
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
                if (this.access && !this.access.canDrive(player.id, target.item.id)) {
                    player.hint('The host has reserved this creation.', this.tick);
                    break;
                }
                player.enter(target, this.space(player), this.tick);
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
    private performAbility(
        player: Participant,
        target: PlayObject,
        kind: 'Light up' | 'Teleport' | 'Pick up' | 'Bounce'
    ) {
        if (kind === 'Light up') {
            target.lit = !target.lit;
            return;
        }
        if (kind === 'Bounce') {
            player.impulse = target.item.abilities?.strength ?? 6;
            return;
        }
        if (kind === 'Pick up') {
            if (
                !player.driver && !player.held && !target.heldBy &&
                ![...this.players.values()].some((p) => p.driver === target)
            ) {
                target.heldBy = player.id;
                player.held = target;
            }
            return;
        }
        const destination = this.byId.get(target.item.abilities?.destination ?? '');
        if (!destination || player.teleportUntil > this.tick || player.driver) {
            return;
        }
        const exit = resolveExit(destination, this.space(player));
        if (exit) {
            player.pedestrian = exit;
            player.teleportUntil = this.tick + 60;
        }
    }
    private animate(target: PlayObject, name: string, play: boolean) {
        if (play) {
            target.animations.set(name, this.tick);
        }
        else {
            target.animations.delete(name);
        }
    }
    private moveObjects(players: readonly Participant[]) {
        const space = this.space();
        for (const body of this.objects) {
            const holder = this.players.get(body.heldBy);
            if (holder) {
                const range = Math.hypot(body.box.width, body.box.depth) / 2 + 0.75;
                body.box = {
                    ...body.box,
                    x: holder.pedestrian.x - Math.sin(holder.yaw) * range,
                    z: holder.pedestrian.z - Math.cos(holder.yaw) * range
                };
                body.altitude = 1;
                continue;
            }
            if (body.heldBy) {
                body.heldBy = '';
                body.altitude = 0;
            }
            const options = body.item.abilities;
            if (body.carrier || body.broken || space.occupied.has(body)) {
                continue;
            }
            const { x, z, yaw } = body.box;
            let to = body.box;
            if (options?.enabled.includes('Spin') && options.axis === 'y') {
                to = { ...to, yaw: yaw + options.spin * Math.PI * step / 180 };
            }
            const goal = destinationFor(body, { players, space, tick: this.tick });
            if (goal) {
                const range = Math.hypot(goal.x - x, goal.z - z);
                if (range <= 0.00001) {
                    continue;
                }
                const fraction = Math.min(1, step * body.item.speed / range);
                to = { ...to, x: x + (goal.x - x) * fraction, z: z + (goal.z - z) * fraction };
            }
            if (to !== body.box) {
                body.box = sweep({
                    from: body.box,
                    to,
                    driver: body,
                    space: { ...space, objects: this.objects.filter((o) => o !== body) }
                }).box;
            }
        }
    }
    private changeGate(player: Participant, target: PlayObject, open: boolean) {
        if (target.open === open) {
            return;
        }
        const space = this.space();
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

    private spin(item: FjordWorld['objects'][number], axis: 'x' | 'z') {
        const settings = item.abilities;
        return settings?.enabled.includes('Spin') && settings.axis === axis
            ? this.tick * step * settings.spin * Math.PI / 180
            : 0;
    }
    private frames(players: readonly Participant[]) {
        const space = this.space();
        const poses = this.objects.filter((object) => !object.broken).map((
            { box, elevation, item, flashTick, lit, animations }
        ) => ({
            id: item.id,
            x: box.x,
            z: box.z,
            yaw: box.yaw,
            y: elevation,
            animations: [...animations].map(([id, start]) => ({ id, start })),
            rx: this.spin(item, 'x'),
            rz: this.spin(item, 'z'),
            lit: lit || this.tick - flashTick < 15
        }));
        const walkers = players.filter((player) => !player.driver && !player.spectating).map((
            { id, pedestrian, yaw }
        ) => ({
            id,
            x: pedestrian.x,
            z: pedestrian.z,
            yaw
        }));
        const frames = new Map<string, PlayFrame>();
        for (const player of players) {
            frames.set(player.id, {
                ...player.view(space, this.tick),
                ...(this.game && !player.spectating ? { game: this.game.status(player, this.tick) } : {}),
                tick: this.tick,
                poses,
                sounds: this.cues,
                players: walkers.filter((walker) => walker.id !== player.id)
            });
        }
        return frames;
    }
}
