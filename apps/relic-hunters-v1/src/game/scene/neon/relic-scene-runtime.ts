import '@babylonjs/core/Culling/ray.js';
import { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera.js';
import { Engine } from '@babylonjs/core/Engines/engine.js';
import { GlowLayer } from '@babylonjs/core/Layers/glowLayer.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { PointLight } from '@babylonjs/core/Lights/pointLight.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { Observable } from '@babylonjs/core/Misc/observable.js';
import { Scene } from '@babylonjs/core/scene.js';

import { type RelicActionInput, type RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import { AdaptiveModels } from '../../../../../../packages/game-assets/adaptive-models.ts';
import { applyEnvironment } from '../../../../../../packages/game-assets/apply-environment.ts';
import type {
    GameLayout,
    GameLayouts,
    LayoutEnvironment
} from '../../../../../../packages/game-assets/layout.ts';

import { type RelicSceneProps } from '../../relic-scene.tsx';
import { ROOM_ROAM_SPRINT_SPEED, ROOM_ROAM_WALK_SPEED } from '../motionTuning.ts';
import { RELIC_NEON_THEME } from '../neonTheme.ts';
import {
    broadcastLocalPosition,
    createRelicMotionState,
    type RelicMotionPhase,
    type RelicMotionRuntimeState
} from '../networking.ts';
import {
    type RelicCameraMode
} from '../relic-scene-model.ts';
import { type ScenePrompt } from '../types.ts';
import { computeRelicTerminalPresentationKey } from './compute-relic-terminal-presentation-key.ts';
import { readRelicFrameReadiness, type RelicFrameReadiness } from './read-relic-frame-readiness.ts';
import {
    createFirstPersonRig,
    syncAvatars,
    type AvatarBundle,
    type FirstPersonRig
} from './relic-avatars.ts';
import {
    ensureCameraModeHasPlayer,
    isAvatarCameraMode,
    readReducedMotionPreference,
    readStoredCameraMode,
    resolveDefaultCameraMode,
    updateCamera
} from './relic-camera.ts';
import {
    createWorldBase,
    rebuildFacility,
    updateRoomHighlights,
    VAULT_BAY,
    type RoomBundle
} from './relic-facility.ts';
import { createFacilityMaterials, type FacilityMaterials } from './relic-materials.ts';
import {
    syncRelics,
    updateRelicMeshes,
    type RelicBundle,
    type RelicPickupPrompt
} from './relic-relics.ts';
import { updateSceneEffects, type SceneEffect } from './relic-review-effects.ts';
import {
    syncReviewPlayback,
    updateReviewPlayback,
    type ReviewAvatarMotion,
    type ReviewPlaybackState
} from './relic-review.ts';
import {
    updateCameraYawFromKeys,
    updatePromptForSelection,
    type PointerLookState
} from './relic-scene-input.ts';
import { clamp, ROOM_HALF_ROAM } from './relic-scene-space.ts';
import { updateAvatarPositions } from './update-avatar-positions.ts';

const RELIC_SCENE_FLYOVER_DURATION_MS = 6200;
const RELIC_SCENE_REDUCED_FLYOVER_DURATION_MS = 650;

interface RelicSceneGraphics {
    readonly canvas: HTMLCanvasElement;
    readonly engine: Engine;
    readonly scene: Scene;
    readonly camera: UniversalCamera;
    readonly materials: FacilityMaterials;
    readonly modelFiles: AdaptiveModels.Config['files'];
    readonly layouts: GameLayouts;
    readonly firstPersonRig: FirstPersonRig;
    readonly initialCameraMode: RelicCameraMode;
    readonly reducedMotion: boolean;
}

export namespace RelicSceneRuntime {
    export interface Input extends RelicSceneProps {
        readonly canvas: HTMLCanvasElement;
        onPromptChange(prompt: ScenePrompt | undefined): void;
        onPickupPromptChange(prompt: RelicPickupPrompt | undefined): void;
        onCameraModeChange(mode: RelicCameraMode): void;
    }
}

export class RelicSceneRuntime {
    cameraYaw: { value: number; } = { value: Math.PI * 0.18 };
    cameraPitch: { value: number; } = { value: -0.06 };
    pointerLook: PointerLookState = { active: false, pointerId: undefined, lastX: 0, lastY: 0 };
    flyoverStartedAtMs: { value?: number; } = { value: undefined };
    motionPhase: { value: RelicMotionPhase; } = { value: 'idle' };
    motion: RelicMotionRuntimeState = createRelicMotionState();
    roamOffset: Vector3 = new Vector3(0, 0, 0);
    roamRoomId: { value?: string; } = { value: undefined };
    pressedKeys: Set<string> = new Set();
    rooms: Map<string, RoomBundle> = new Map();
    avatars: Map<string, AvatarBundle> = new Map();
    relics: Map<string, RelicBundle> = new Map();
    effects: SceneEffect[] = [];
    review: ReviewPlaybackState = {
        key: undefined,
        queue: [],
        index: 0,
        cueStartedAtMs: undefined,
        completed: false,
        notifiedKey: undefined
    };
    reviewAvatarMotions: Map<string, ReviewAvatarMotion> = new Map();
    nearbyRelic: { value?: RelicPickupPrompt; } = { value: undefined };
    transientMeshes: Mesh[] = [];
    vaultBackdrop: Mesh[] = [];
    mapKey: { value?: string; } = { value: undefined };
    pulsePhase: { value: number; } = { value: 0 };
    canvas: HTMLCanvasElement;
    engine: Engine;
    scene: Scene;
    camera: UniversalCamera;
    glow: GlowLayer;
    materials: FacilityMaterials;
    snapshot: { value: RelicPublicSnapshot; };
    localPlayerId: { value: string | undefined; };
    selectedRoomId: { value: string | undefined; };
    primedAction: { value: RelicActionInput | undefined; };
    focusRoomId: { value: string | undefined; };
    rtcReady: { value: boolean; };
    inputEnabled: { value: boolean; };
    cameraMode: { value: RelicCameraMode; };
    previousCameraMode: { value: RelicCameraMode; };
    flyoverDurationMs: { value: number; };
    reducedMotion: { value: boolean; };
    firstPersonRig: FirstPersonRig;
    onSelectRoom: { value(roomId: string): void; };
    onPrimeAction: { value: (action: RelicActionInput) => void; };
    onPickupRelic: { value: (relicId: string) => void; };
    onPromptChange: { value(prompt?: ScenePrompt): void; };
    onPickupPromptChange: { value(prompt?: RelicPickupPrompt): void; };
    onCameraModeChange: { value(mode: RelicCameraMode): void; };
    reviewDirector: { value: boolean; };
    onReviewPlaybackComplete: { value: () => void; };
    private frameReadinessBeforeDraw: RelicFrameReadiness | undefined;
    readonly models: AdaptiveModels;
    readonly vaultBay: GameLayout | undefined;
    readonly modelRedraw = new Observable<void>();
    nextModelReportMs = 0;
    renderCount = 0;
    terminal = false;
    terminalKey: string | undefined;

    constructor(input: RelicSceneRuntime.Input, graphics: RelicSceneGraphics) {
        this.canvas = graphics.canvas;
        this.engine = graphics.engine;
        this.scene = graphics.scene;
        this.camera = graphics.camera;
        this.vaultBay = graphics.layouts[VAULT_BAY];
        this.glow = createRelicSceneLighting(this.scene, this.vaultBay?.environment);
        this.materials = graphics.materials;
        this.models = new AdaptiveModels(this.scene, {
            files: graphics.modelFiles,
            baseUrl: import.meta.env.BASE_URL,
            quality: 'auto',
            fetch: globalThis.fetch,
            requestRedraw: () => this.modelRedraw.notifyObservers()
        });
        this.models.setEnvironment(this.vaultBay?.environment);
        this.snapshot = { value: input.snapshot };
        this.localPlayerId = { value: input.localPlayerId };
        this.selectedRoomId = { value: input.selectedRoomId };
        this.primedAction = { value: input.primedAction };
        this.focusRoomId = { value: input.focusRoomId };
        this.rtcReady = { value: input.rtcReady };
        this.inputEnabled = { value: input.inputEnabled };
        this.cameraMode = { value: graphics.initialCameraMode };
        this.previousCameraMode = {
            value: graphics.initialCameraMode === 'flyover' ? 'overview' : graphics.initialCameraMode
        };
        this.flyoverDurationMs = {
            value: graphics.reducedMotion
                ? RELIC_SCENE_REDUCED_FLYOVER_DURATION_MS
                : RELIC_SCENE_FLYOVER_DURATION_MS
        };
        this.reducedMotion = { value: graphics.reducedMotion };
        this.firstPersonRig = graphics.firstPersonRig;
        this.onSelectRoom = { value: input.onSelectRoom };
        this.onPrimeAction = { value: input.onPrimeAction };
        this.onPickupRelic = { value: input.onPickupRelic };
        this.onPromptChange = { value: input.onPromptChange };
        this.onPickupPromptChange = { value: input.onPickupPromptChange };
        this.onCameraModeChange = { value: input.onCameraModeChange };
        this.reviewDirector = { value: input.reviewDirector };
        this.onReviewPlaybackComplete = { value: input.onReviewPlaybackComplete };
        // The Scene owns this observer; current membership is selected before glow and main draws.
        this.scene.onAfterActiveMeshesEvaluationObservable.add(() => {
            if (this.scene.activeCamera === this.camera) {
                this.frameReadinessBeforeDraw = readRelicFrameReadiness(this);
            }
        });
    }

    /** Draws once and returns this camera's readiness captured before its contributing passes. */
    renderScene(): RelicFrameReadiness | undefined {
        this.frameReadinessBeforeDraw = undefined;
        const overhead = this.camera.position.y > 12;
        this.scene.fogDensity = overhead ? 0.003 : 0.012;
        for (const mesh of this.vaultBackdrop) {
            mesh.isVisible = !overhead;
        }
        this.scene.render();
        return this.frameReadinessBeforeDraw;
    }
}

export function createRelicSceneRuntime(input: RelicSceneRuntime.Input): RelicSceneRuntime {
    const { canvas } = input;
    const engine = new Engine(canvas, true, {
        adaptToDeviceRatio: true,
        antialias: true,
        preserveDrawingBuffer: true,
        stencil: true
    });
    try {
        return createRelicSceneOnEngine(input, engine);
    }
    catch (error) {
        engine.dispose();
        throw error;
    }
}

function createRelicSceneOnEngine(input: RelicSceneRuntime.Input, engine: Engine): RelicSceneRuntime {
    const { canvas, snapshot, localPlayerId } = input;
    engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 2));
    const scene = new Scene(engine);
    scene.clearColor = Color4.FromHexString('#0c2632ff');
    scene.fogColor = Color3.FromHexString('#0c2632');
    scene.fogMode = Scene.FOGMODE_EXP2;
    scene.ambientColor = Color3.FromHexString('#8fcfff');
    scene.imageProcessingConfiguration.exposure = 0.98;
    scene.imageProcessingConfiguration.contrast = 1.03;

    const camera = new UniversalCamera('relic-next-camera', Vector3.Zero(), scene);
    camera.minZ = 0.1;
    camera.maxZ = 220;
    scene.activeCamera = camera;

    const materials = createFacilityMaterials(scene);
    const initialCameraMode = resolveDefaultCameraMode(snapshot, localPlayerId, readStoredCameraMode());
    const runtime = new RelicSceneRuntime(input, {
        canvas,
        engine,
        scene,
        camera,
        materials,
        modelFiles: import.meta.env.GAME_ASSET_FILES,
        layouts: import.meta.env.GAME_ASSET_LAYOUTS,
        initialCameraMode,
        reducedMotion: readReducedMotionPreference(),
        firstPersonRig: createFirstPersonRig(scene, camera, materials)
    });
    runtime.terminalKey = computeRelicTerminalPresentationKey(input.snapshot);
    runtime.terminal = runtime.terminalKey !== undefined;
    runtime.inputEnabled.value = input.inputEnabled && !runtime.terminal;
    createWorldBase(runtime);
    syncRelicSceneSnapshot(runtime);
    return runtime;
}

function createRelicSceneLighting(scene: Scene, environment: LayoutEnvironment | undefined): GlowLayer {
    const hemi = new HemisphericLight('neon-dystopia-hemi', new Vector3(0.2, 1, 0.1), scene);
    hemi.intensity = 1.25;

    const key = new DirectionalLight('neon-dystopia-key', new Vector3(-0.35, -0.88, -0.42), scene);
    key.intensity = 2.2;
    applyEnvironment(hemi, key, environment);

    const fill = new PointLight('neon-dystopia-fill', new Vector3(0, 10, -10), scene);
    fill.intensity = 0.35;
    fill.range = 54;
    fill.diffuse = Color3.FromHexString(RELIC_NEON_THEME.cyanSoft);

    const glow = new GlowLayer('neon-dystopia-glow', scene);
    glow.intensity = 0.34;
    glow.blurKernelSize = 28;

    return glow;
}

export function syncRelicSceneSnapshot(runtime: RelicSceneRuntime): void {
    const snapshot = runtime.snapshot.value;
    const mapKey = JSON.stringify(snapshot.map);
    if (mapKey !== runtime.mapKey.value) {
        rebuildFacility(runtime, snapshot);
        runtime.mapKey.value = mapKey;
    }
    syncRelics(runtime, snapshot);
    syncReviewPlayback(runtime, snapshot);
    syncAvatars(runtime, snapshot);
    ensureCameraModeHasPlayer(runtime);
    updateRoomHighlights(runtime);
    updatePromptForSelection(runtime, runtime.selectedRoomId.value);
}

export function updateRelicSceneMotion(runtime: RelicSceneRuntime, frameTimeMs: number): void {
    const stepSeconds = Math.min(MAX_MOTION_STEP_SECONDS, frameTimeMs / 1000);
    runtime.pulsePhase.value += stepSeconds;
    updateLocalRoam(runtime, stepSeconds);
    updateAvatarPositions(runtime);
    updateRelicMeshes(runtime, stepSeconds);
    updateReviewPlayback(runtime);
    updateSceneEffects(runtime);
    updateCamera(runtime);
    if (runtime.snapshot.value?.phase !== 'review') {
        void broadcastLocalPosition(runtime);
    }
}

function updateLocalRoam(runtime: RelicSceneRuntime, stepSeconds: number): void {
    updateCameraYawFromKeys(runtime);
    const snapshot = runtime.snapshot.value;
    const localPlayer = snapshot?.players.find((player) => player.playerId === runtime.localPlayerId.value);
    if (
        !snapshot ||
        !localPlayer ||
        localPlayer.escaped ||
        localPlayer.defeated ||
        snapshot.phase === 'lobby' ||
        snapshot.phase === 'review'
    ) {
        runtime.motionPhase.value = 'idle';
        return;
    }
    if (!isAvatarCameraMode(runtime.cameraMode.value)) {
        runtime.motionPhase.value = 'idle';
        return;
    }
    const rawRight = (runtime.pressedKeys.has('d') || runtime.pressedKeys.has('arrowright') ? 1 : 0) -
        (runtime.pressedKeys.has('a') || runtime.pressedKeys.has('arrowleft') ? 1 : 0);
    const rawForward = (runtime.pressedKeys.has('w') || runtime.pressedKeys.has('arrowup') ? 1 : 0) -
        (runtime.pressedKeys.has('s') || runtime.pressedKeys.has('arrowdown') ? 1 : 0);
    const forward = new Vector3(Math.sin(runtime.cameraYaw.value), 0, Math.cos(runtime.cameraYaw.value));
    const right = new Vector3(Math.cos(runtime.cameraYaw.value), 0, -Math.sin(runtime.cameraYaw.value));
    const direction = new Vector3(
        right.x * rawRight + forward.x * rawForward,
        0,
        right.z * rawRight + forward.z * rawForward
    );
    if (direction.lengthSquared() <= 0.0001) {
        runtime.motionPhase.value = 'idle';
        return;
    }
    direction.normalize();
    const sprinting = runtime.pressedKeys.has('shift');
    const speed = sprinting ? ROOM_ROAM_SPRINT_SPEED : ROOM_ROAM_WALK_SPEED;
    runtime.roamOffset.addInPlace(direction.scale(speed * stepSeconds));
    runtime.roamOffset.x = clamp(runtime.roamOffset.x, -ROOM_HALF_ROAM, ROOM_HALF_ROAM);
    runtime.roamOffset.z = clamp(runtime.roamOffset.z, -ROOM_HALF_ROAM, ROOM_HALF_ROAM);
    runtime.motionPhase.value = sprinting ? 'sprint' : 'walk';
}

const MAX_MOTION_STEP_SECONDS = 0.045;
