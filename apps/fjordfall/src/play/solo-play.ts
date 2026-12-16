import { FixedStepClock } from '@shared/resilience/timing/fixed-step-clock.ts';

import { AbilityTrial } from '../abilities/ability-trial.ts';
import { controlsMotion } from '../abilities/ability.ts';
import { canTransform, type TravelForm } from '../abilities/travel-design.ts';
import type { ActiveWorldEffect, WorldEffectControl } from '../abilities/world-effect.ts';
import { BridgeDelivery, isBrokenBridge } from '../games/broken-bridge.ts';
import { adventureFor, type Adventure } from '../games/create-adventure.ts';
import type { GameStatus } from '../games/game-definition.ts';
import { GameSession } from '../games/game-session.ts';
import type { HostPermissions } from '../multiplayer/host-permissions.ts';
import {
    isAnimationAction,
    SELF,
    type AnimationAction,
    type RuleAction,
    type sounds
} from '../rules/object-rule.ts';
import { RuleTimeline } from '../rules/rule-timeline.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../world/fjord-world.ts';
import type { WorldPortal } from '../world/workspace-slot.ts';
import { createPlayObjects } from './create-play-objects.ts';
import { fly } from './creative-flight.ts';
import { FishMeal } from './fish-meal.ts';
import { moveObjects } from './move-objects.ts';
import { nearestVisible } from './nearest-interaction.ts';
import { Participant, step } from './participant.ts';
import { moveTransports } from './physics/transports.ts';
import {
    blocksTransition,
    computePlaySpace,
    resolveExit,
    resolveSpawn,
    type PlayObject,
    type WalkingPosition
} from './play-space.ts';
import type { RainbowBridge } from './rainbow-bridge.ts';
import { RainbowCrossing } from './rainbow-crossing.ts';
import { ResidentInvitation, type ResidentGuest } from './resident-guest.ts';
import { swimShore } from './swim.ts';
import {
    swimmerControls,
    swimmerFrame,
    type Steering,
    type SwimmerView
} from './swimmer-view.ts';
import { syncParticipants } from './sync-participants.ts';
import {
    adventureMovement,
    arrivingCompanion,
    companionModel,
    flyAlongside,
    followingCompanion,
    scoutAhead,
    swimAlongside,
    type CompanionMovement
} from './travelling-companion.ts';
import { TripCamera } from './trip-camera.ts';
import { verticalFovDegrees } from './visibility.ts';
import { WorldEffectSession } from './world-effect-session.ts';

export interface WalkingView extends GroundPoint {
    readonly yaw: number;
    readonly pitch: number;
    readonly thirdPerson: boolean;
}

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
    readonly guest?: ResidentGuest;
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

export interface SoloFrame extends PlayFrame {
    readonly poses: readonly (Pose & {
        readonly swimTicks?: number;
        readonly travel?: { readonly flying: boolean; readonly metres: number; };
    })[];
    readonly rainbowBridge?: RainbowBridge;
    readonly effect?: ActiveWorldEffect;
    readonly food?: GroundPoint & { readonly y: number; };
    readonly depth?: number;
}
interface Camera extends GroundPoint {
    readonly roll?: number;
    readonly y: number;
    readonly yaw: number;
    readonly pitch: number;
}
interface Pose extends GroundPoint {
    readonly hoist?: PlayObject['hoist'];
    readonly id: string;
    readonly y: number;
    readonly yaw: number;
    readonly rx: number;
    readonly rz: number;
    readonly animations: readonly { id: string; start: number; }[];
    readonly lit: boolean;
}

interface Avatar extends GroundPoint {
    readonly y: number;
    readonly id: string;
    readonly yaw: number;
}

export namespace SoloPlay {
    export interface SetCompanionInput {
        readonly home: WorldObject | undefined;
        readonly travelling: boolean;
        readonly here: boolean;
        readonly entry?: 'arrival' | 'meeting';
        readonly movement?: CompanionMovement;
    }
    export interface Preview {
        readonly mode: 'camera' | 'workshop' | 'trial';
        readonly test?: string;
    }
}

export class SoloPlay {
    readonly invitation: ResidentInvitation;
    access?: HostPermissions;
    // One nanosecond of tolerance keeps exact frame splits from losing a step to rounding.
    private readonly clock = new FixedStepClock({ stepSeconds: step, maxFrameSeconds: 5 * step }, -0.000001);
    private elapsedMs = 0;
    private timeline = new RuleTimeline();
    private readonly world: FjordWorld;
    private completedTicks = 0;
    private tick = 0;
    private objects: PlayObject[];
    private byId: Map<string, PlayObject>;

    private readonly players = new Map<string, Participant>();
    private pendingLookSeconds = 0;
    private cues: typeof sounds[number][] = [];

    private readonly spawn;
    private readonly game?: GameSession;
    private readonly bridge?: BridgeDelivery;
    private readonly adventure?: Adventure;
    private readonly lighthousePier?: GroundPoint;
    private readonly rescueMarkers?: ReadonlySet<string>;
    private readonly terrain;
    private space(exclude?: Participant) {
        return {
            ...computePlaySpace(
                this.companion?.body.item.swim
                    ? this.objects.filter((other) => other !== this.companion?.body)
                    : this.objects,
                this.players.values(),
                exclude
            ),
            diving: this.game?.diving,
            terrain: this.terrain,
            floor: exclude?.driver?.floor ?? exclude?.floor
        };
    }
    private readonly bridgeTrial: boolean;
    private readonly previewId?: string;
    private readonly previewMode?: SoloPlay.Preview['mode'];
    private readonly trial?: AbilityTrial;
    get trialSuccess() {
        return this.trial?.success;
    }
    constructor(world: FjordWorld, previewId?: string, preview?: SoloPlay.Preview) {
        this.world = world;
        this.invitation = new ResidentInvitation(world);
        const adventure = adventureFor(world);
        this.adventure = adventure;
        if (adventure === 'The Lost Lighthouse') {
            this.lighthousePier = world.objects.find((item) => item.id === 'lighthouse');
        }
        if (adventure === 'Rescue' && world.game) {
            this.rescueMarkers = new Set(world.game.objectives.map((goal) => goal.object));
        }
        this.spawn = world.game?.spawn ?? swimShore(world);
        if (world.game) {
            this.game = new GameSession(world.game, world.objects);
        }
        this.terrain = world.terrain;
        this.previewMode = preview?.mode;
        this.previewId = previewId;
        this.clock.advance(0);
        this.objects = createPlayObjects(world);
        this.byId = new Map(this.objects.map((object) => [object.item.id, object]));
        if (!previewId && !preview && isBrokenBridge(world)) {
            this.bridge = BridgeDelivery.start(this.byId);
        }
        const target = previewId ? this.byId.get(previewId) : undefined;
        this.bridgeTrial = preview?.test === 'World effect' && target?.item.worldEffect === 'Rainbow bridge';
        this.effects = new WorldEffectSession(
            preview?.test === 'World effect' && !this.bridgeTrial ? target : undefined,
            world.terrain
        );
        const name = target?.item.abilities?.enabled.find((ability) => ability === preview?.test);
        if (target && name) {
            this.trial = new AbilityTrial(target, name);
        }
    }

    get transformation(): { form: TravelForm; height: number; } | undefined {
        const driver = this.players.get('solo')?.driver;
        if (!driver || this.access || this.game || !canTransform(driver.item)) {
            return;
        }
        return { form: driver.flying ? 'Wings' : 'Wheels', height: driver.altitude };
    }
    transform(id: string, form: TravelForm) {
        const player = this.players.get('solo');
        if (player?.driver?.item.id === id && this.transformation) {
            player.transform(form);
        }
    }

    get companionTarget() {
        const player = this.players.get('solo');
        if (player && this.adventure && this.companion && !this.access) {
            return this.game?.nextObjective(player);
        }
    }
    get waitingForWater() {
        return this.companion?.waiting ?? false;
    }
    private companion?: {
        waiting: boolean;
        body: PlayObject;
        source: WorldObject;
        original: PlayObject | undefined;
        movement: CompanionMovement;
        travelling: boolean;
    };
    setCompanion(
        { home, travelling, here, entry = 'arrival', movement = 'Ground' }: SoloPlay.SetCompanionInput
    ): WorldObject | undefined {
        if (this.access || this.previewId || this.previewMode || (this.game && (!this.adventure || here))) {
            return;
        }
        if (this.companion) {
            const { body, original } = this.companion;
            if (
                here && original && this.companion.source === home && this.companion.travelling === travelling &&
                this.companion.movement === movement
            ) {
                return body.item;
            }
            if (original) {
                this.objects[this.objects.indexOf(body)] = original;
                this.byId.set(original.item.id, original);
            }
            else if (!this.adventure) {
                this.objects = this.objects.filter((other) => other !== body);
                this.byId.delete(body.item.id);
            }
            this.companion = undefined;
        }
        if (!home || (!here && !travelling)) {
            return;
        }
        const original = here ? this.byId.get(home.id) : undefined;
        if (
            here &&
            (!original || original.broken || original.heldBy || original.carrier || this.space().occupied.has(original))
        ) {
            return;
        }
        if (this.adventure) {
            movement = adventureMovement(this.adventure, movement);
        }
        const model = !travelling || entry === 'meeting'
            ? companionModel(home)
            : arrivingCompanion({
                world: this.world,
                source: home,
                here,
                player: {
                    ...this.meetingPoint('solo') ?? this.resetPoint(),
                    yaw: this.players.get('solo')?.yaw ?? 0
                },
                movement
            });
        if (!model) {
            return;
        }
        const { abilities, ...rest } = model;
        const item = travelling ? followingCompanion(model, movement) : rest;
        const [body] = createPlayObjects({ ...this.world, objects: [item] });
        this.companion = { body, source: home, original, travelling, movement, waiting: false };
        this.placeCompanion(this.companion, entry);
        return item;
    }

    private placeCompanion(
        { body, original, travelling, movement }: NonNullable<SoloPlay['companion']>,
        entry: SoloPlay.SetCompanionInput['entry']
    ) {
        // Scouts appear only in solo poses. Collision, quest and rule lookups keep the course unchanged.
        if (this.adventure) {
            const player = this.players.get('solo');
            if (player) {
                this.moveCompanion(player, undefined, true);
            }
            return;
        }
        if (original) {
            this.objects[this.objects.indexOf(original)] = body;
        }
        else {
            this.objects.push(body);
        }
        this.byId.set(body.item.id, body);
        if (entry === 'arrival' && travelling && movement !== 'Ground') {
            const player = this.players.get('solo') ?? new Participant('solo', this.soloStart());
            this.moveCompanion(player, undefined, true);
        }
    }

    private moveCompanion(player: Participant, steering: Steering | undefined, arrival: boolean) {
        const companion = this.companion;
        if (!companion?.travelling || (!this.adventure && companion.movement === 'Ground')) {
            return;
        }
        const swimmer = steering && this.byId.get(steering.id);
        const rider = player.driver;
        const leader = swimmer
            ? { ...swimmer.box, yaw: swimmer.box.yaw + Math.PI / 2, y: swimmer.elevation + swimmer.bounds.y }
            : this.flight ?? {
                ...rider?.box ?? player.eyes,
                y: rider ? rider.deck + 1 : player.eyes.y,
                yaw: player.yaw
            };
        if (this.adventure && companion.movement !== 'Swim') {
            const target = this.companionTarget;
            scoutAhead({
                body: companion.body,
                leader: { ...leader, y: rider?.elevation ?? player.floor },
                target: target ? this.byId.get(target)?.box : undefined,
                movement: companion.movement,
                arrival
            });
        }
        else if (companion.movement === 'Fly') {
            flyAlongside({ body: companion.body, leader, terrain: this.terrain, arrival });
        }
        else {
            companion.waiting = !swimAlongside({
                body: companion.body,
                space: this.space(),
                leader: this.adventure
                    ? { ...leader, x: leader.x + 2.2 * Math.cos(leader.yaw), z: leader.z - 2.2 * Math.sin(leader.yaw) }
                    : leader,
                waiting: arrival || companion.waiting,
                tick: arrival ? 0 : this.tick
            });
        }
    }

    private readonly crossing = new RainbowCrossing();
    private readonly effects: WorldEffectSession;
    effectControl(view?: SwimmerView | 'Fly'): WorldEffectControl | undefined {
        const player = this.players.get('solo');
        if (!player || this.access || this.game || player.spectating) {
            return;
        }
        if (this.crossing.bridge) {
            return this.crossing.control(player, this.space(player));
        }
        const source = this.effects.source ?? this.previewId ?? (view === 'Fly'
            ? undefined
            : view?.id ?? player.driver?.item.id ?? player.held?.item.id ?? this.nearbyEffect(player));
        const body = source ? this.byId.get(source) : undefined;
        const timed = this.effects.control(body, this.tick);
        if (
            timed || view || player.driver || this.bridge ||
            !this.objects.some((object) => object.item.worldEffect === 'Rainbow bridge')
        ) {
            return timed;
        }
        return this.crossing.control(player, this.space(player), body);
    }

    private nearbyEffect(player: Participant) {
        if (!this.objects.some((body) => body.item.worldEffect)) {
            return;
        }
        return nearestVisible({
            player: player.eyes,
            view: player,
            space: this.space(),
            eligible: (body) => !!body.item.worldEffect
        })?.item.id;
    }
    changeEffect(source: string, start: boolean, view?: SwimmerView | 'Fly') {
        const control = this.effectControl(view);
        if (!control || control.source !== source || control.active === start) {
            return;
        }
        if (control.kind === 'Rainbow bridge') {
            this.crossing.change(control);
        }
        else if (start) {
            this.effects.start(control, this.tick);
        }
        else {
            this.effects.stop();
        }
    }

    private meal?: FishMeal;
    builtTogether(id: string) {
        return this.game?.builtTogether(id) ?? false;
    }
    jumping(id: string) {
        return !!this.byId.get(id)?.breach;
    }
    get feeding() {
        return !!this.meal?.active(this.tick);
    }
    feed(id: string) {
        if (this.feeding) {
            return false;
        }
        this.meal = FishMeal.start(this.byId.get(id), this.space(), this.tick);
        return !!this.meal;
    }
    focus() {
        const player = this.players.get('solo');
        if (!player || player.driver || player.spectating || player.held || this.previewId || this.game) {
            return;
        }
        return player.promptTarget?.item.id ?? nearestVisible({
            player: player.eyes,
            view: player,
            space: this.space(),
            eligible: () => true
        })?.item.id;
    }
    nearbyPortal(links: readonly WorldPortal[]) {
        const player = this.players.get('solo');
        if (!links.length || !player || player.driver || player.spectating || player.held) {
            return;
        }
        return nearestVisible({
            player: player.eyes,
            view: player,
            space: this.space(),
            eligible: (object) => links.some((link) => link.object === object.item.id)
        })?.item.id;
    }
    private initialLanding?: WalkingPosition;
    // Resolve once before resuming a saved view or entering a vehicle. An avatar
    // already standing on this landing would otherwise displace its own marker.
    private soloStart() {
        return this.initialLanding ??= resolveSpawn(this.space(), this.spawn);
    }
    resetPoint(): GroundPoint {
        const { x, z } = this.soloStart().point;
        return { x, z };
    }
    private releasedSwimmer?: PlayObject;
    get watchingRelease() {
        return !!this.releasedSwimmer;
    }
    stopWatchingRelease() {
        this.releasedSwimmer = undefined;
    }
    startAtCreation(
        id: string,
        aspect = 1,
        meeting?: { readonly travelling: boolean; readonly movement?: CompanionMovement; }
    ) {
        if (meeting && !this.players.size) {
            const home = this.world.objects.find((item) => item.id === id);
            if (!home || !this.setCompanion({ home, ...meeting, here: true, entry: 'meeting' })) {
                return;
            }
        }
        const body = this.byId.get(id);
        if (!body || this.players.size || body.broken) {
            return;
        }
        if (this.bridgeTrial) {
            this.players.set('solo', this.crossing.trialPlayer(body, this.space()));
            return;
        }
        if (body.item.swim && !meeting) {
            if (!this.access && !this.game && !this.previewId) {
                this.releasedSwimmer = body;
            }
            return;
        }
        const { x, z, width, depth } = body.box;
        const radius = Math.hypot(width, depth) / 2;
        const fit = radius / (Math.max(.25, aspect) * Math.tan(verticalFovDegrees * Math.PI / 360) * .9);
        const distance = Math.max(4, fit + radius, body.bounds.height * 1.4);
        const space = this.space();
        let spawn = resolveSpawn(space, { x, z: z + distance });
        if (Math.hypot(spawn.point.x - x, spawn.point.z - z) < distance - .01) {
            spawn = resolveSpawn(space, { x: x + (x > 0 ? -distance : distance), z });
        }
        const player = new Participant('solo', spawn);
        this.faceCreation(player, body);
        if (meeting?.travelling) {
            this.moveCompanion(player, undefined, true);
            if (meeting.movement === 'Swim' && !this.waitingForWater) {
                this.faceCreation(player, body);
            }
            if (meeting.movement === 'Fly') {
                player.pitch = 0;
            }
        }
        if (body.item.abilities?.enabled.some(controlsMotion)) {
            player.enter(body, this.space(), this.tick);
        }
        this.players.set('solo', player);
    }
    private faceCreation(player: Participant, body: PlayObject) {
        const eyes = player.eyes;
        const dx = eyes.x - body.box.x, dz = eyes.z - body.box.z;
        player.yaw = Math.atan2(dx, dz);
        player.pitch = Math.atan2(body.elevation + body.bounds.y - eyes.y, Math.hypot(dx, dz));
    }
    private watchRelease() {
        const body = this.releasedSwimmer;
        if (!body) {
            return;
        }
        const player = this.players.get('solo');
        if (!player || body.broken || player.driver || player.held || player.spectating) {
            this.stopWatchingRelease();
            return;
        }
        this.faceCreation(player, body);
        if (this.tick * step >= 3) {
            this.stopWatchingRelease();
        }
    }
    meetingPoint(id: string): GroundPoint | undefined {
        const player = this.players.get(id);
        if (!player) {
            return;
        }
        const { x, z } = player.driver?.box ?? player.pedestrian;
        return { x, z };
    }
    walkingView(): WalkingView | undefined {
        const player = this.players.get('solo');
        if (!player || player.driver || player.spectating) {
            return;
        }
        const { yaw, pitch, thirdPerson, pedestrian } = player;
        return { x: pedestrian.x, z: pedestrian.z, yaw, pitch, thirdPerson };
    }
    bridgeReturnBank(): GroundPoint | undefined {
        const player = this.players.get('solo');
        if (player && this.crossing.bridge) {
            return this.crossing.returnBank(player, this.space(player));
        }
    }
    restoreWalk(view: WalkingView) {
        this.stopWatchingRelease();
        const player = new Participant('solo', resolveSpawn(this.space(), view));
        player.yaw = view.yaw;
        player.pitch = view.pitch;
        player.thirdPerson = view.thirdPerson;
        this.players.set('solo', player);
    }

    readonly tripCamera = new TripCamera();
    tripFrame(playback: TripCamera.Playback): PlayFrame {
        return this.tripCamera.present(playback, {
            player: this.players.get('solo'),
            companion: this.companion?.body,
            objects: this.objects,
            terrain: this.terrain
        });
    }

    private flight?: Camera;
    advance(elapsedSeconds: number, input: PlayInput, view?: SwimmerView | 'Fly'): SoloFrame {
        if (
            this.releasedSwimmer && (
                view || input.move || input.strafe || input.turn || input.lift || input.lookX || input.lookY ||
                input.camera || input.interact || input.honk || input.lights
            )
        ) {
            this.stopWatchingRelease();
        }
        const flying = view === 'Fly' && !this.game && !this.previewId && !this.players.get('solo')?.driver;
        const watching = view === 'Fly' ? undefined : swimmerControls(view, this.byId, input);
        const steering = watching?.steering;
        if (steering) {
            this.meal = undefined;
        }
        if (!flying) {
            this.flight = undefined;
        }
        const frames = this.simulate(
            elapsedSeconds,
            new Map([['solo', watching || flying ? idleInput : input]]),
            { steering }
        );
        const frame = frames.get('solo')!;
        let display: SoloFrame = swimmerFrame(frame, watching, input.aspect);
        if (flying) {
            const next = fly({
                camera: this.flight ?? frame.camera,
                input,
                seconds: elapsedSeconds,
                terrain: this.terrain
            });
            this.flight = next.camera;
            display = { ...frame, ...next, prompt: '' };
        }

        const player = this.players.get('solo');
        if (!view && this.lighthousePier && player?.thirdPerson && player.driver?.item.id === 'ride') {
            display = { ...display, camera: computeLighthouseCamera(player, player.driver, this.lighthousePier) };
        }
        if (!view && player?.thirdPerson && !player.driver && !player.spectating) {
            const { x, z } = player.pedestrian;
            if (Math.hypot(x - frame.camera.x, z - frame.camera.z) > .75) {
                display = {
                    ...display,
                    players: [{ id: player.id, x, z, y: player.floor + player.altitude, yaw: player.yaw }]
                };
            }
        }
        display = this.invitation.show(display, this.byId);
        display = this.meal?.show(display) ?? display;
        return this.crossing.bridge
            ? { ...display, rainbowBridge: this.crossing.bridge }
            : this.effects.show(display, input);
    }
    advanceRoom(elapsedSeconds: number, inputs: ReadonlyMap<string, PlayInput | TickInput>) {
        this.crossing.clear();
        this.effects.stop();
        this.stopWatchingRelease();
        return this.simulate(elapsedSeconds, inputs);
    }
    private roster(inputs: ReadonlyMap<string, PlayInput | TickInput>) {
        const everyone = syncParticipants({
            members: this.players,
            inputs,
            access: this.access,
            spawn: (id) => {
                if (id === 'solo' && !this.access && !this.game && !this.previewId && !this.players.size) {
                    return this.soloStart();
                }
                // Start on opposite sides of the supply lane even if one room member arrives later.
                const lane = this.access && this.game?.pairedBuild
                    ? id === this.access.director ? 'left' : 'right'
                    : 'center';
                return resolveSpawn(this.space(), this.spawn, lane);
            },
            enterPreview: (player) => this.enterPreview(player)
        });
        const players = everyone.filter((player) => !player.spectating);
        this.game?.syncPlayers(players);
        return { everyone, players };
    }
    private resetRound(inputs: ReadonlyMap<string, PlayInput | TickInput>) {
        this.completedTicks += this.tick;
        this.tick = 0;
        this.players.clear();
        this.cues = [];
        this.timeline = new RuleTimeline();
        this.objects = createPlayObjects(this.world);
        this.byId = new Map(this.objects.map((object) => [object.item.id, object]));
        const idle = new Map<string, PlayInput>();
        for (const [id, input] of inputs) {
            idle.set(id, { ...idleInput, aspect: input.aspect });
        }
        return this.roster(idle);
    }
    private simulate(
        elapsedSeconds: number,
        inputs: ReadonlyMap<string, PlayInput | TickInput>,
        solo?: { readonly steering: Steering | undefined; }
    ): ReadonlyMap<string, PlayFrame> {
        this.cues = [];
        const soloSandbox = !!solo && !this.access && !this.game;
        const soloFreePlay = soloSandbox && !this.previewId && !this.previewMode && !this.bridge;
        let { everyone, players } = this.roster(inputs);
        if (!this.tick) {
            this.watchRelease();
        }
        this.elapsedMs += elapsedSeconds * 1000;
        const frameSeconds = this.clock.advance(this.elapsedMs);
        this.pendingLookSeconds += frameSeconds;
        while (this.clock.consumeStep()) {
            // Keep only the portion of this frame's pointer movement after the tick boundary.
            this.pendingLookSeconds = Math.max(0, this.pendingLookSeconds - step);
            const tail = frameSeconds > 0 ? this.pendingLookSeconds / frameSeconds : 0;
            this.tick++;
            if (this.game?.intermission) {
                for (const input of inputs.values()) {
                    if ('sample' in input) {
                        input.sample();
                    }
                }
                if (this.game.restart(this.tick)) {
                    ({ everyone, players } = this.resetRound(inputs));
                }
                continue;
            }
            for (const player of everyone) {
                if (player.spectating) {
                    player.explore(inputs.get(player.id)!);
                }
            }
            for (const player of players) {
                player.move({
                    soloFreePlay,
                    source: inputs.get(player.id)!,
                    tail,
                    space: { ...this.space(player), inventions: soloSandbox, rainbowBridge: this.crossing.bridge },
                    tick: this.tick
                });
            }
            for (const player of players) {
                player.interactWith({ ...this.space(), inventions: soloSandbox }, this.tick);
            }
            this.advanceObjectsAndRules(players, solo?.steering, soloSandbox);
            for (const player of players) {
                this.trial?.motion(player, this.terrain, this.tick);
                player.clearEdges();
            }
            this.watchRelease();
        }
        return this.frames(everyone, !!solo);
    }

    private advanceObjectsAndRules(players: Participant[], steering: Steering | undefined, inventions: boolean) {
        const space = this.space();
        const call = this.effects.advance(this.tick, this.byId);
        moveObjects(
            players,
            { ...space, inventions, steering, call, feeding: this.meal?.diner(this.tick) },
            this.tick
        );
        const leader = this.players.get('solo');
        if (leader && this.companion) {
            this.moveCompanion(leader, steering, false);
        }
        this.game?.advance({ tick: this.tick, players, objects: this.byId, space });
        this.timeline.beginTick(this.tick, players, inventions ? space : undefined);
        for (const source of this.objects) {
            this.evaluate(source, players);
        }
        if (inventions) {
            const message = moveTransports(this.space(), this.tick);
            this.bridge?.advance();
            if (message) {
                leader?.hint(message, this.tick);
            }
        }
    }

    private enterPreview(player: Participant) {
        const preview = this.previewId && this.byId.get(this.previewId);
        if (!preview) {
            return;
        }
        const settings = preview.item.abilities;
        if (this.previewMode === 'workshop' && settings) {
            if (settings.enabled.includes('Light up')) {
                this.apply(player, preview, { kind: 'Light up', target: SELF });
            }
            if (settings.enabled.includes('Play sound')) {
                this.apply(player, preview, { kind: 'Play sound', target: SELF, sound: settings.sound });
            }
        }
        if (this.previewMode === 'camera' || settings?.enabled.some(controlsMotion)) {
            player.enter(preview, this.space(player), this.tick);
            if (this.previewMode === 'camera') {
                player.thirdPerson = false;
                player.mounted = true;
            }
        }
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
                player.hint(
                    source.item.abilities?.rideable
                        ? 'Someone is already riding.'
                        : 'Someone else is driving ' + source.item.name + '.',
                    this.tick
                );
                events.Interact = false;
            }
            let on = 0, off = 0;
            let switched = '';
            for (
                const { action, trigger } of this.timeline.actions({
                    source,
                    player,
                    events,
                    firstPlayer: player === players[0]
                })
            ) {
                const wasOpen = source.open;
                const previousTeleport = player.teleportUntil;
                const change = this.apply(player, source, action);
                if (change && (events.Interact || trigger === 'Cargo arrives' || trigger === 'Creation arrives')) {
                    switched = change.name;
                    if (change.running) {
                        on++;
                    }
                    else {
                        off++;
                    }
                }
                this.trial?.performed(action, player, wasOpen, previousTeleport);
            }
            if (on + off) {
                const label = on + off === 1 ? switched : (on + off) + ' parts';
                const state = on && off ? on + ' on, ' + off + ' off' : on ? 'On' : 'Off';
                player.hint(label + ' · ' + state, this.tick);
            }
        }
    }

    private apply(player: Participant, source: PlayObject, action: RuleAction) {
        const target = action.target === SELF ? source : this.byId.get(action.target);
        if (!target) {
            return;
        }
        if (isAnimationAction(action)) {
            return this.controlAnimation(target, action);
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
            case 'Give item':
                player.inventory.add(action.name);
                break;
            case 'Join team':
                player.team = action.name;
                break;
            case 'Set state':
                this.timeline.setState(target, action.name);
                break;
            case 'Set variable':
            case 'Add to variable':
                this.timeline.writeVariable(target, action);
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
            player.gravity = target.physics.gravity;
            player.impulse = target.item.abilities?.strength ?? 6;
            return;
        }
        if (kind === 'Pick up') {
            if (this.access && !this.access.canCarry(player.id, target.item.id)) {
                player.hint('The host has reserved this creation.', this.tick);
                return;
            }
            if (
                !player.driver && !player.held && !target.broken && !target.heldBy && !target.carrier &&
                ![...this.players.values()].some((p) => p.driver === target)
            ) {
                player.pickUp(target);
            }
            return;
        }
        const destination = this.byId.get(target.item.abilities?.destination ?? '');
        if (!destination || player.teleportUntil > this.tick || player.driver) {
            return;
        }
        const exit = resolveExit(destination, this.space(player));
        if (exit) {
            player.pedestrian = exit.point;
            player.floor = exit.floor;
            player.teleportUntil = this.tick + 60;
        }
    }
    private controlAnimation(target: PlayObject, action: AnimationAction) {
        switch (action.kind) {
            case 'Switch on':
                return this.switchOn(target, action.name);
            case 'Toggle animation': {
                const running = !target.animations.has(action.name);
                this.animate(target, action.name, running);
                return { name: target.item.name, running };
            }
            case 'Start animation':
                this.animate(target, action.name, true);
                break;
            case 'Stop animation':
                if (target.animations.delete(action.name)) {
                    return { name: target.item.name, running: false };
                }
                break;
        }
    }
    private switchOn(target: PlayObject, name: string) {
        const clip = target.item.parts?.find((part) => part.id === name)?.clip;
        if (!clip) {
            return;
        }
        const start = target.animations.get(name);
        if (
            start !== undefined && (clip.loop || (this.tick - start) * step * clip.speed < clip.duration * clip.repeat)
        ) {
            return;
        }
        this.animate(target, name, true);
        return { name: target.item.name, running: true };
    }
    private animate(target: PlayObject, name: string, play: boolean) {
        if (play) {
            target.animations.set(name, this.tick);
        }
        else {
            target.animations.delete(name);
        }
    }
    private changeGate(player: Participant, target: PlayObject, open: boolean) {
        if (target.open === open) {
            return;
        }
        const space = this.space();
        if (space.occupied.has(target) || target.grip || target.carrier?.load === target) {
            return;
        }
        if (blocksTransition(target, space, open)) {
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
    private poses(solo: boolean) {
        const visible = solo && this.adventure && this.companion && !this.access
            ? [...this.objects, this.companion.body]
            : this.objects;
        return visible.filter((object) =>
            !object.broken && !(this.companion?.waiting && this.companion.body === object)
        ).map((
            { box, elevation, hoist, item, flashTick, lit, animations, breach, swimTicks, flying, groundMetres }
        ) => ({
            id: item.id,
            x: box.x,
            z: box.z,
            yaw: box.yaw,
            ...(solo && item.swimDesign ? { swimTicks } : {}),
            ...(solo && item.travelDesign
                ? {
                    travel: {
                        flying: flying ||
                            (this.companion?.body.item === item && this.companion.travelling &&
                                this.companion.movement === 'Fly'),
                        metres: groundMetres
                    }
                }
                : {}),
            y: elevation,
            ...(hoist ? { hoist } : {}),
            animations: [...animations].map(([id, start]) => ({ id, start: this.completedTicks + start })),
            rx: this.spin(item, 'x'),
            rz: breach?.pitch ?? this.spin(item, 'z'),
            lit: lit || this.tick - flashTick < 15 ||
                (this.adventure === 'The Lost Lighthouse' && this.companion?.body.item === item)
        }));
    }
    private frames(players: readonly Participant[], solo: boolean) {
        const space = this.space();
        const poses = this.poses(solo);
        const walkers = players.filter((player) =>
            !player.spectating && (!player.driver || player.driver.item.abilities?.rideable)
        ).map(({ id, pedestrian, yaw, floor, altitude, driver }) => ({
            id,
            x: driver?.box.x ?? pedestrian.x,
            z: driver?.box.z ?? pedestrian.z,
            y: driver ? driver.deck : floor + altitude,
            yaw
        }));
        const frames = new Map<string, PlayFrame>();
        for (const player of players) {
            // The crossing and shelter have open centres. Their trigger boxes span the whole lane.
            const markers = solo && player.driver?.item.id === 'ride' && this.rescueMarkers;
            const view = markers
                ? { ...space, objects: space.objects.filter(({ item }) => item.solid || !markers.has(item.id)) }
                : space;
            frames.set(player.id, {
                ...player.view({ ...view, inventions: solo && !this.access && !this.game }, this.tick),
                ...(this.game && !player.spectating ? { game: this.game.status(player, this.tick) } : {}),
                ...(solo && !this.access && this.bridge ? { game: this.bridge.status() } : {}),
                tick: this.completedTicks + this.tick,
                poses,
                sounds: this.cues,
                players: walkers.filter((walker) => walker.id !== player.id)
            });
        }
        return frames;
    }
}

function computeLighthouseCamera(player: Participant, ride: PlayObject, pier: GroundPoint): Camera {
    const { x, z } = ride.box;
    const { yaw, pitch } = player;
    // Rise and pull back continuously along the crossing, clearing the gate and leaving room for the tower.
    const distance = Math.max(11, 23 - .45 * Math.hypot(x - pier.x, z - pier.z));
    return {
        x: x + Math.sin(yaw) * distance,
        z: z + Math.cos(yaw) * distance,
        y: ride.elevation + distance * .337,
        yaw,
        pitch: pitch - .145
    };
}
