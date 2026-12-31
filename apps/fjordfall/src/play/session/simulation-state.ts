import { FixedStepClock } from '@shared/resilience/timing/fixed-step-clock.ts';

import { isLittleFjordVillage } from '../../games/village/little-fjord-village.ts';
import { VillageAdventures } from '../../games/village/village-adventures.ts';
import { walkingDeck } from '../village/village-walk.ts';

import { AbilityTrial } from '../../abilities/ability-trial.ts';
import { adventureFor, type Adventure } from '../../games/create-adventure.ts';
import { startChallenge } from '../../games/creative/challenge.ts';
import { fantasyDestination } from '../../games/fantasy/destination.ts';
import { GameSession } from '../../games/session/game-session.ts';
import type { HostPermissions } from '../../multiplayer/host-permissions.ts';
import type { sounds } from '../../rules/rule-actions.ts';
import { RuleTimeline } from '../../rules/rule-timeline.ts';
import type {
    FjordWorld,
    GroundPoint,
    WorldObject
} from '../../world/fjord-world.ts';
import type { CompanionMovement } from '../companions/travelling-companion.ts';
import { RainbowCrossing } from '../effects/rainbow-crossing.ts';
import { WorldEffectSession } from '../effects/world-effect-session.ts';
import { Participant, step } from '../participant.ts';
import type { FallenBranch } from '../physics/fallen-branch.ts';
import { MachineTrial } from '../physics/machine-trial.ts';
import { computePlaySpace } from '../physics/play-space.ts';
import { Pulley } from '../physics/pulley.ts';
import { shellFactory, type ShellFactory } from '../physics/shell-factory.ts';
import { LooseToys } from '../physics/toys/loose-toys.ts';
import { resolveSpawn, type WalkingPosition } from '../physics/walking-position.ts';
import type { PlayObject } from '../play-object.ts';
import type { Camera, SoloPlay } from '../solo-play.ts';
import { FishMeal } from '../swimming/fish-meal.ts';
import type { ShoreView } from '../swimming/swimmer-view.ts';
import { swimShore } from '../swimming/swimming-space.ts';
import { ResidentInvitation } from '../village/resident-guest.ts';
import { createPlayObjects } from './create-play-objects.ts';

export class SimulationState {
    shellBank?: boolean;
    branch?: FallenBranch;
    readonly loose = new LooseToys(this);
    readonly pulley = new Pulley(this);
    readonly factory?: ShellFactory;
    readonly village?: VillageAdventures;
    readonly walkingDeck?: ReturnType<typeof walkingDeck>;
    readonly invitation: ResidentInvitation;
    access?: HostPermissions;
    // One nanosecond of tolerance keeps exact frame splits from losing a step to rounding.
    readonly clock = new FixedStepClock({ stepSeconds: step, maxFrameSeconds: 5 * step }, -0.000001);
    elapsedMs = 0;
    timeline = new RuleTimeline();
    readonly world: FjordWorld;
    completedTicks = 0;
    tick = 0;
    objects: PlayObject[];
    byId: Map<string, PlayObject>;

    readonly players = new Map<string, Participant>();
    pendingLookSeconds = 0;
    cues: typeof sounds[number][] = [];

    readonly spawn;
    readonly game?: GameSession;
    readonly challenge: ReturnType<typeof startChallenge>;
    readonly adventure?: Adventure;
    readonly lighthousePier?: GroundPoint;
    readonly passThroughMarkers?: ReadonlySet<string>;
    readonly pickups?: ReadonlySet<string>;
    readonly terrain;
    space(exclude?: Participant, objects: readonly PlayObject[] = this.objects) {
        return {
            ...computePlaySpace(
                this.companion?.body.item.swim
                    ? objects.filter((other) => other !== this.companion?.body)
                    : objects,
                this.players.values(),
                exclude
            ),
            walkingDeck: !exclude?.driver ? this.walkingDeck : undefined,
            machineTrial: this.access ? undefined : this.machineTrial,
            factory: this.access ? undefined : this.factory,
            branch: this.branch,
            diving: this.game?.diving,
            adventure: !!this.adventure,
            terrain: this.terrain,
            floor: exclude?.driver?.floor ?? exclude?.floor
        };
    }
    readonly bridgeTrial: boolean;
    readonly previewId?: string;
    readonly previewMode?: SoloPlay.Preview['mode'];
    readonly machineTrial?: MachineTrial;
    readonly trial?: AbilityTrial;
    constructor(world: FjordWorld, previewId?: string, preview?: SoloPlay.Preview) {
        this.world = world;
        this.invitation = new ResidentInvitation(world);
        const adventure = adventureFor(world);
        this.adventure = adventure;
        if (adventure === 'The Lost Lighthouse') {
            this.lighthousePier = world.objects.find((item) => item.id === 'lighthouse');
        }
        if (adventure === 'Rescue' && world.game) {
            this.passThroughMarkers = new Set(world.game.objectives.map((goal) => goal.object));
        }
        if (world.game && fantasyDestination(world.game)) {
            const markers = world.game.objectives.filter((goal) => goal.kind === 'Checkpoint' || goal.kind === 'Craft');
            const pickups = world.game.objectives.filter((goal) => goal.kind === 'Collect');
            if (markers.length) {
                this.passThroughMarkers = new Set(markers.map((goal) => goal.object));
            }
            if (pickups.length) {
                this.pickups = new Set(pickups.map((goal) => goal.object));
            }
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
        if (!previewId && !preview && isLittleFjordVillage(world)) {
            this.walkingDeck = walkingDeck(world, this.byId);
        }
        if (!previewId && !preview) {
            this.challenge = startChallenge(world, this.byId);
            if (!world.game) {
                this.factory = shellFactory(this.byId);
                if (isLittleFjordVillage(world)) {
                    this.village = new VillageAdventures(world, this.byId);
                }
            }
        }
        const target = previewId ? this.byId.get(previewId) : undefined;
        if (target && !world.game && preview?.test === 'machine') {
            this.machineTrial = new MachineTrial(target);
        }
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

    get companionTarget() {
        const player = this.players.get('solo');
        if (player && this.adventure && this.companion && !this.access) {
            return this.game?.nextObjective(player);
        }
    }
    readonly restingOriginals = new Map<PlayObject, PlayObject>();
    companion?: {
        waiting: boolean;
        skyGreeting: boolean;
        body: PlayObject;
        source: WorldObject;
        original: PlayObject | undefined;
        movement: CompanionMovement;
        travelling: boolean;
    };
    readonly crossing = new RainbowCrossing();
    readonly effects: WorldEffectSession;
    meal?: FishMeal;
    initialLanding?: WalkingPosition;
    // Resolve once before resuming a saved view or entering a vehicle. An avatar
    // already standing on this landing would otherwise displace its own marker.
    soloStart() {
        return this.initialLanding ??= resolveSpawn(this.space(), this.spawn);
    }
    resetPoint(): GroundPoint {
        const { x, z } = this.soloStart().point;
        return { x, z };
    }
    releasedSwimmer?: PlayObject;
    shoreView?: ShoreView;
    meetingPoint(id: string): GroundPoint | undefined {
        const player = this.players.get(id);
        if (!player) {
            return;
        }
        const { x, z } = player.driver?.box ?? player.pedestrian;
        return { x, z };
    }
    flight?: Camera;
}
