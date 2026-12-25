import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import type { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import type { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import type {
    ArenaEvent,
    ArenaRecentTotals,
    ArenaSnapshot,
    PickupIntent,
    PlayerArenaState,
    PlayerCombatState,
    PlayerHitAccepted,
    PlayerHitIntent,
    ShotAccepted,
    ShotIntent,
    Vec3Tuple
} from '@ar-eye-hunter/arena-contracts.ts';
import type { RallarFacade } from '@shared-web/browser/rallar.ts';

import type { ArenaTournamentSnapshot } from '@ar-eye-hunter/arena-tournament-snapshot.ts';
import type { AdaptiveModel } from '../../../../../packages/game-assets/adaptive-models.ts';
import type { ModelQuality } from '../../../../../packages/game-assets/model-quality.ts';

import type {
    PlayerPose,
    RemotePlayer,
    RemoteShot
} from '../arena-contracts.ts';
import type { ArenaLinkState, ArenaPresenceNotice } from '../squad-link.ts';
import type { ArenaTournamentClient } from '../tournament/arena-tournament-client.ts';
import type { ArenaSceneState } from './arena-scene-state.ts';

export interface BabylonArenaProps {
    readonly modelQuality?: ModelQuality;
    readonly tournament?: {
        readonly snapshot: ArenaTournamentSnapshot;
        readonly sendControls: (input: ArenaTournamentClient.Controls) => void;
    };
    readonly localSessionId?: string;
    readonly localUsername: string;
    readonly localColor: string;
    readonly roomId?: string;
    readonly roomReady: boolean;
    /** The page is disconnected from the arena on screen and connecting to it again. */
    readonly rejoining: boolean;
    readonly networkEnabled: boolean;
    readonly spectating: boolean;
    readonly authority: ArenaSceneState.Authority;
    readonly linkState: ArenaLinkState;
    readonly presenceNotices: readonly ArenaPresenceNotice[];
    readonly diagnosticsAttributes?: Readonly<Record<string, string>>;
    readonly remotePlayers: ReadonlyMap<string, RemotePlayer>;
    readonly remoteShots: readonly RemoteShot[];
    readonly remotePlayerHits: readonly PlayerHitAccepted[];
    readonly remoteEvents: readonly ArenaEvent[];
    /** The arena accepted now, which can be ahead of the last React render; a frame publishes against it. */
    readonly getArenaSnapshot: () => ArenaSnapshot | undefined;
    readonly onLocalPose: (
        pose: Omit<PlayerPose, 'sessionId' | 'username' | 'color'>,
        recentTotals?: readonly ArenaRecentTotals[]
    ) => void;
    readonly onLocalShot: (
        shot: Omit<ShotIntent, 'sessionId' | 'username' | 'color'>,
        accepted: ShotAccepted
    ) => void;
    readonly onPlayerHitIntent: (intent: PlayerHitIntent) => void;
    readonly onPickupIntent: (intent: PickupIntent) => void;
    readonly onLocalCombatChange: (combat: PlayerCombatState) => void;
    readonly onLocalPlayerChange: (player: Pick<PlayerArenaState, 'vitals' | 'loadout'>) => void;
    readonly onArenaSnapshot: ArenaSceneState.PublishSnapshot;
}

export interface RemoteAvatar {
    readonly root: TransformNode;
    readonly explorer: AdaptiveModel;
    readonly health: Mesh;
    readonly healthMaterial: StandardMaterial;
    readonly accentMaterial: StandardMaterial;
    observedAtMs: number;
    greeted: boolean;
    readonly labelTexture: DynamicTexture;
}

export interface PickupAvatar {
    readonly root: TransformNode;
    readonly core: Mesh;
    readonly ring: Mesh;
    readonly label: Mesh;
    readonly material: StandardMaterial;
    readonly labelTexture: DynamicTexture;
}

export interface TargetAvatar {
    readonly root: TransformNode;
    readonly iris: Mesh;
    readonly pupil: Mesh;
    readonly ring: Mesh;
    readonly halo: Mesh;
    readonly shardA: Mesh;
    readonly shardB: Mesh;
    readonly label: Mesh;
    readonly labelTexture: DynamicTexture;
    readonly coreMaterial: StandardMaterial;
    readonly pupilMaterial: StandardMaterial;
    readonly ringMaterial: StandardMaterial;
    readonly labelMaterial: StandardMaterial;
}

export interface TransientEffect {
    readonly startedAtMs: number;
    readonly durationMs: number;
    readonly meshes: readonly Mesh[];
    readonly materials: readonly StandardMaterial[];
    readonly textures?: readonly DynamicTexture[];
    readonly update?: (ageMs: number, progress: number) => void;
}

export interface ArenaSceneClock {
    /** The match's time: cooldowns, deaths, pickups and every date another page reads. It can stand still. */
    readonly nowEpochMs: () => number;
    /** The frames' time: movement and what is only drawn, which a match clock standing still must not stop. */
    readonly nowMonotonicMs: () => number;
    /** Judges a server deadline, such as the director's heartbeat. */
    readonly compareDeadline: RallarFacade['compareDeadline'];
}

export interface MutableInputState {
    moveX: number;
    moveZ: number;
    sprint: boolean;
    dash: boolean;
    slide: boolean;
    jump: boolean;
    fire: boolean;
    altFire: boolean;
    overdrive: boolean;
    pause: boolean;
}

export interface LocalPoseHistory {
    readonly observedAtMonotonicMs: number;
    readonly position: Vec3Tuple;
    readonly rotation: Vec3Tuple;
}

export type MutableButtonAction = Exclude<keyof MutableInputState, 'moveX' | 'moveZ'>;
