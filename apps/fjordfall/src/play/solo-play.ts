import { canTransform, type TravelForm } from '../abilities/travel-design.ts';
import type { ActiveWorldEffect } from '../abilities/world-effect.ts';
import { computeVolume } from '../drawing/extrusion.ts';
import { visibleSurface } from '../drawing/sculpt/block-stroke.ts';
import type { GameStatus } from '../games/game-definition.ts';
import type { HostPermissions } from '../multiplayer/host-permissions.ts';
import type { TurnFollower } from '../parts/follow-turns.ts';
import type { sounds } from '../rules/rule-actions.ts';
import { hasShellBank, shellBank } from '../terrain/shell-bank.ts';
import type { CompanionPersonality } from '../world/companion-choice.ts';
import type {
    FjordWorld,
    GroundPoint,
    WorldObject
} from '../world/fjord-world.ts';
import type { WorldPortal } from '../world/storage/workspace-slot.ts';
import {
    setRoutines,
    type CompanionRoutine,
    type RoutineStop
} from './companion-routine.ts';
import { explorerActivity } from './explorer-activity.ts';
import type { ExplorerGesture, GesturePose } from './explorer-gesture.ts';
import {
    beginInspection,
    clearHop,
    greetingStep
} from './inspection.ts';
import { nearestVisible } from './nearest-interaction.ts';
import { defaultWalkingPitch, Participant } from './participant.ts';
import type { CartPose } from './physics/cart.ts';
import { branchFits, FallenBranch } from './physics/fallen-branch.ts';
import type { LooseToys } from './physics/loose-toys.ts';
import type { Pulley } from './physics/pulley.ts';
import { resolveSpawn } from './physics/walking-position.ts';
import type { PlayObject } from './play-object.ts';
import type { RainbowBridge } from './rainbow-bridge.ts';
import type { ResidentGuest } from './resident-guest.ts';
import { advanceSolo } from './session/advance-solo.ts';
import { startAtCreation, type VisitDistance } from './session/creation-release.ts';
import { effectControl } from './session/effect-control.ts';
import { visibleObjects } from './session/frames.ts';
import { setCompanion } from './session/set-companion.ts';
import { simulate } from './session/simulate.ts';
import { SimulationState } from './session/simulation-state.ts';
import { steeredHome } from './session/steered-home.ts';
import { FishMeal } from './swimming/fish-meal.ts';
import type { SwimmerView } from './swimming/swimmer-view.ts';
import { exitVehicle } from './travel/vehicle-interaction.ts';
import { flightReach, type CompanionMovement } from './travelling-companion.ts';
import { TripCamera } from './trip-camera.ts';
import { visibleDistance } from './visible-distance.ts';
import { whaleCabin } from './whale-cabin.ts';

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
    readonly landing?: LooseToys['landing'];
    readonly rolling?: LooseToys['rolling'];
    readonly hand?: { readonly id: string; readonly diameter: number; readonly height: number; };
    readonly shellBank?: true;
    readonly branchLift?: number;
    readonly poses: readonly (Pose & {
        readonly pulley?: Pulley['pose'];
        readonly beltDirection?: number;
        readonly turnDegrees?: number;
        readonly springs?: TurnFollower['springs'];
        readonly parcel?: CompanionRoutine['parcel'];
        readonly swimTicks?: number;
        readonly travel?: { readonly flying: boolean; readonly metres: number; readonly cart?: CartPose; };
    })[];
    readonly machineTrace?: string;
    readonly rainbowBridge?: RainbowBridge;
    readonly effect?: ActiveWorldEffect;
    readonly food?: GroundPoint & { readonly y: number; };
    readonly depth?: number;
}
export function travelHeading(camera: Camera) {
    return camera.heading ?? camera.yaw;
}

export interface Camera extends GroundPoint {
    readonly heading?: number;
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
        readonly resting?: readonly WorldObject[];
        readonly home: WorldObject | undefined;
        readonly travelling: boolean;
        readonly here: boolean;
        readonly entry?: 'arrival' | 'meeting';
        readonly movement?: CompanionMovement;
        readonly withoutWings?: true;
    }
    export interface Preview {
        readonly mode: 'camera' | 'workshop' | 'trial';
        readonly test?: string;
    }
}

export class SoloPlay {
    private readonly session: SimulationState;
    constructor(world: FjordWorld, previewId?: string, preview?: SoloPlay.Preview) {
        this.session = new SimulationState(world, previewId, preview);
    }
    exploreShore() {
        if (this.session.shellBank !== undefined) {
            return;
        }
        // Decide once from the saved world, before travelling companions join the display.
        const { terrain, objects, game, access, challenge, previewId, previewMode } = this.session;
        this.session.shellBank = !game && !access && !challenge && !previewId && !previewMode &&
            hasShellBank(terrain, objects);
        if (this.session.shellBank && branchFits(terrain, objects)) {
            this.session.branch = new FallenBranch();
        }
    }
    get factory() {
        return this.session.factory;
    }
    get pulley() {
        return this.session.pulley;
    }
    get access() {
        return this.session.access;
    }
    set access(value: HostPermissions | undefined) {
        this.session.access = value;
    }
    get invitation() {
        return this.session.invitation;
    }
    get shoreFriend() {
        const { companion, players, shellBank: exploring } = this.session;
        if (!exploring || !companion?.travelling || companion.waiting || companion.body.broken) {
            return;
        }
        const player = players.get('solo');
        if (!player || player.spectating || (player.driver?.bottom ?? player.altitude) > 2) {
            return;
        }
        const point = player.driver?.box ?? player.pedestrian;
        const friend = companion.body.box;
        const range = companion.movement === 'Fly'
            ? flightReach(companion.body)
            : companion.body.item.behavior?.spacing ?? 5;
        if (
            Math.hypot(point.x - shellBank.x, point.z - shellBank.z) <= 2.5 &&
            Math.hypot(friend.x - point.x, friend.z - point.z) <= range + 1.5
        ) {
            return companion.source;
        }
    }
    get companionTarget() {
        return this.session.companionTarget;
    }
    get adventureScout() {
        const { companion, adventure, access } = this.session;
        if (adventure && !access && companion?.travelling && !companion.waiting && !companion.body.broken) {
            return companion.source;
        }
    }
    decorateHome(home: GroundPoint | 'Precise' | undefined) {
        for (const body of this.session.objects) {
            if (body.routine) {
                body.routine.decoration = home;
            }
        }
    }
    // Call after setCompanion with local drawing IDs. Paused friends stay put, omitted friends return home.
    setRoutines(places: ReadonlyMap<string, RoutineStop>, paused: ReadonlySet<string> = new Set()) {
        setRoutines(this.session, places, paused);
    }
    setCompanion(choice: SoloPlay.SetCompanionInput) {
        return setCompanion(this.session, choice);
    }
    canIntroduce(id: string, place?: GroundPoint) {
        const { companion, byId, game } = this.session;
        const resident = byId.get(id);
        if (game || !companion?.travelling || companion.waiting || !resident || resident === companion.body) {
            return false;
        }
        if (place && Math.hypot(resident.box.x - place.x, resident.box.z - place.z) > 1.5) {
            return false;
        }
        const { body } = companion;
        const space = this.session.space();
        if ([body, resident].some((item) => item.broken || item.heldBy || item.carrier || space.occupied.has(item))) {
            return false;
        }
        // Friends face each other independently of which way the camera is pointing.
        const player = { ...body.box, y: body.elevation + body.bounds.y };
        // visibleDistance measures horizontal reach. Height consumes part of the same five metres.
        const vertical = resident.elevation + resident.bounds.y - player.y;
        const remaining = 5 ** 2 - vertical ** 2;
        if (remaining < 0) {
            return false;
        }
        const range = Math.sqrt(remaining);
        return visibleDistance(resident, { player, range, planes: [], objects: space.objects }) <= range;
    }
    effectControl(view?: SwimmerView | 'Fly') {
        return effectControl(this.session, view);
    }
    resetPoint() {
        return this.session.resetPoint();
    }
    meetingPoint(id: string) {
        return this.session.meetingPoint(id);
    }
    startAtCreation(
        id: string,
        aspect = 1,
        meeting?: { readonly travelling: boolean; readonly movement?: CompanionMovement; readonly withoutWings?: true; }
    ) {
        startAtCreation(this.session, { id, aspect, meeting });
    }
    visitCreation(id: string, aspect: number, visit: VisitDistance = 'view') {
        startAtCreation(this.session, { id, aspect, visit });
    }
    pauseForGame(id: string) {
        const route = this.session.byId.get(id)?.routine;
        if (!route || route.place.post || route.paused) {
            return;
        }
        route.paused = true;
        return () => {
            route.paused = false;
        };
    }
    offerLift(id: string) {
        const { companion, byId, restingOriginals } = this.session;
        const peer = byId.get(id);
        if (
            !peer || !companion || companion.movement === 'Swim' || !restingOriginals.has(peer) ||
            peer.routine || !this.canIntroduce(id)
        ) {
            return;
        }
        const origin = peer.box;
        const space = this.session.space();
        for (const [dx, dz] of [[2, 0], [-2, 0], [0, -2], [0, 2]]) {
            const stop = { ...origin, x: origin.x + dx, z: origin.z + dz };
            if (!clearHop({ actor: peer, flyer: companion.body }, stop, space)) {
                continue;
            }
            peer.inspection = undefined;
            return {
                x: stop.x,
                z: stop.z,
                land: () => {
                    if (
                        this.session.companion !== companion || byId.get(id) !== peer || peer.routine ||
                        peer.box.x !== origin.x || peer.box.z !== origin.z || !this.canIntroduce(id) ||
                        !clearHop({ actor: peer, flyer: companion.body }, stop, this.session.space())
                    ) {
                        return false;
                    }
                    peer.box = stop;
                    return true;
                }
            };
        }
    }
    greetNeighbour(id: string, visitor: CompanionPersonality, host: CompanionPersonality) {
        const { byId, companion, tick } = this.session;
        const peer = byId.get(id);
        if (
            !peer || !companion || peer.inspection || companion.body.inspection || companion.movement !== 'Ground' ||
            !this.canIntroduce(id)
        ) {
            return;
        }
        const { body } = companion;
        body.inspection = greetingStep(body, peer, { tick, personality: visitor });
        const reply = greetingStep(peer, body, { tick, personality: host });
        if (reply) {
            peer.inspection = { ...reply, home: peer.box };
        }
    }
    inspectInvention(target: string | undefined, personality: CompanionPersonality, neighbour?: string) {
        const { companion, byId, tick } = this.session;
        if (companion?.travelling && companion.movement === 'Ground' && !companion.waiting) {
            const toy = target ? byId.get(target) : undefined;
            for (const peer of this.session.restingOriginals.keys()) {
                if (toy && peer.item.id === neighbour && !peer.routine) {
                    const walk = beginInspection(peer, toy, { tick, personality: 'Curious' });
                    if (walk) {
                        peer.inspection = { ...walk, home: peer.box };
                    }
                }
                else if (peer.inspection) {
                    peer.inspection = { ...peer.inspection, start: tick - 96 };
                }
            }
            companion.body.inspection = toy ? beginInspection(companion.body, toy, { tick, personality }) : undefined;
        }
    }
    advance(elapsedSeconds: number, input: PlayInput, view?: SwimmerView | 'Fly') {
        const friend = this.session.companion?.body;
        if (
            friend?.inspection &&
            (view || input.move || input.turn || input.lookX || input.lookY || input.strafe || input.interact ||
                input.honk || input.lights)
        ) {
            friend.inspection = undefined;
        }
        const frame = advanceSolo(this.session, { elapsedSeconds, input, view });
        // A blocked chase camera omits the walking avatar to avoid clipping through it.
        if (
            !view && !frame.message && !frame.players.length && this.revealProgress !== undefined &&
            this.walkingView()?.thirdPerson
        ) {
            return { ...frame, message: 'Step away from the wall to see yourself.' };
        }
        return frame;
    }
    get intermission() {
        return this.session.game?.intermission;
    }
    get trialSuccess() {
        return this.session.trial?.success;
    }
    get transformation(): { form: TravelForm; height: number; } | undefined {
        const driver = this.session.players.get('solo')?.driver;
        if (!driver || this.session.access || this.session.game || !canTransform(driver.item)) {
            return;
        }
        return { form: driver.flying ? 'Wings' : 'Wheels', height: driver.altitude };
    }
    exitVehicle(id: string) {
        const player = this.session.players.get('solo');
        if (!this.session.access && player?.driver?.item.id === id) {
            exitVehicle(player, this.session.space(), this.session.tick);
        }
    }
    transform(id: string, form: TravelForm) {
        const player = this.session.players.get('solo');
        if (player?.driver?.item.id === id && this.transformation) {
            player.transform(form);
        }
    }

    get waitingForWater() {
        return this.session.companion?.waiting ?? false;
    }
    changeEffect(source: string, start: boolean, view?: SwimmerView | 'Fly') {
        const control = this.effectControl(view);
        if (!control || control.source !== source || control.active === start) {
            return;
        }
        if (control.kind === 'Rainbow bridge') {
            this.session.crossing.change(control);
        }
        else if (start) {
            this.session.effects.start(control, this.session.tick);
        }
        else {
            this.session.effects.stop();
        }
    }

    builtTogether(id: string) {
        return this.session.game?.builtTogether(id) ?? false;
    }
    jumping(id: string) {
        return !!this.session.byId.get(id)?.breach;
    }
    get feeding() {
        return !!this.session.meal?.active(this.session.tick);
    }
    feed(id: string) {
        if (this.feeding) {
            return false;
        }
        this.session.meal = FishMeal.start(this.session.byId.get(id), this.session.space(), this.session.tick);
        return !!this.session.meal;
    }
    get loose() {
        return this.session.loose;
    }
    get whaleCabin() {
        return whaleCabin(this.session);
    }
    focus() {
        const player = this.session.players.get('solo');
        if (
            this.loose.active || !player || player.driver || player.spectating || player.held ||
            this.session.previewId || this.session.game
        ) {
            return;
        }
        return player.promptTarget?.item.id ?? nearestVisible({
            player: player.eyes,
            view: player,
            space: this.session.space(),
            eligible: () => true
        })?.item.id;
    }
    nearbyPortal(links: readonly WorldPortal[]) {
        const player = this.session.players.get('solo');
        if (!links.length || !player || player.driver || player.spectating || player.held) {
            return;
        }
        return nearestVisible({
            player: player.eyes,
            view: player,
            space: this.session.space(),
            eligible: (object) => links.some((link) => link.object === object.item.id)
        })?.item.id;
    }
    get watchingRelease() {
        return !!this.session.releasedSwimmer;
    }
    stopWatchingRelease() {
        this.session.releasedSwimmer = undefined;
    }
    private reveal?: { gesture?: ExplorerGesture; start: number; };

    private drawing?: WorldObject;

    get form() {
        return this.session.access ? undefined : this.drawing;
    }

    become(item: WorldObject | undefined) {
        if (item && !visibleSurface(computeVolume(item.sketch), item.parts ?? []).cells.some(Boolean)) {
            return false;
        }
        if (!this.showExplorer()) {
            return false;
        }
        this.drawing = item;
        return true;
    }

    gesture(name: ExplorerGesture) {
        this.showExplorer(name);
    }

    private showExplorer(gesture?: ExplorerGesture) {
        const player = this.session.players.get('solo');
        if (!player || player.driver || player.spectating || this.session.access || this.session.previewId) {
            return;
        }
        this.stopWatchingRelease();
        this.tripCamera.select('Steady');
        player.thirdPerson = true;
        player.pitch = defaultWalkingPitch;
        this.reveal = { gesture, start: this.session.completedTicks + this.session.tick };
        return true;
    }

    steeredHome(item: WorldObject, view: SwimmerView | undefined) {
        return steeredHome(this.session, item, view);
    }
    get pilot() {
        const player = this.session.players.get('solo');
        const vehicle = player?.driver;
        if (
            !player?.thirdPerson || !vehicle || this.session.access || this.session.previewId ||
            vehicle.item.abilities?.rideable || vehicle.load ||
            !vehicle.item.abilities?.enabled.some((a) => a === 'Drive' || a === 'Fly')
        ) {
            return;
        }
        return vehicle.flying ? 'Fly' as const : 'Drive' as const;
    }
    get explorerActivity() {
        return explorerActivity(this.session);
    }

    private get revealProgress() {
        if (this.reveal) {
            const progress = (this.session.completedTicks + this.session.tick - this.reveal.start) / 90;
            if (progress >= 0 && progress < 1) {
                return progress;
            }
        }
    }

    get gesturePose(): GesturePose | undefined {
        const name = this.reveal?.gesture;
        const progress = this.revealProgress;
        if (name && progress !== undefined) {
            return { name, progress };
        }
    }

    // Navigation follows the current feet. A saved return view resolves its floor again on arrival.
    walkingPosition() {
        const player = this.session.players.get('solo');
        if (!player || player.driver || player.spectating) {
            return;
        }
        return { x: player.pedestrian.x, y: player.floor + player.altitude, z: player.pedestrian.z };
    }
    walkingView(): WalkingView | undefined {
        const player = this.session.players.get('solo');
        if (!player || player.driver || player.spectating) {
            return;
        }
        const { yaw, pitch, thirdPerson, pedestrian } = player;
        return { x: pedestrian.x, z: pedestrian.z, yaw, pitch, thirdPerson };
    }
    bridgeReturnBank(): GroundPoint | undefined {
        const player = this.session.players.get('solo');
        if (player && this.session.crossing.bridge) {
            return this.session.crossing.returnBank(player, this.session.space(player));
        }
    }
    restoreWalk(view: WalkingView) {
        this.stopWatchingRelease();
        const player = new Participant('solo', resolveSpawn(this.session.space(), view));
        player.yaw = view.yaw;
        player.pitch = view.pitch;
        player.thirdPerson = view.thirdPerson;
        this.session.players.set('solo', player);
    }

    readonly tripCamera = new TripCamera();
    tripFrame(playback: TripCamera.Playback): SoloFrame {
        return this.tripCamera.present(playback, {
            player: this.session.players.get('solo'),
            companion: this.session.companion?.body,
            objects: visibleObjects(this.session, true),
            terrain: this.session.terrain
        });
    }

    advanceRoom(elapsedSeconds: number, inputs: ReadonlyMap<string, PlayInput | TickInput>) {
        this.session.crossing.clear();
        this.session.effects.stop();
        this.stopWatchingRelease();
        return simulate(this.session, { elapsedSeconds, inputs });
    }
}
