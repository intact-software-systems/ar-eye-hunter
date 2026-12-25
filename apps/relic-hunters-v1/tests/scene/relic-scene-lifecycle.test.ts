// @vitest-environment happy-dom
import { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera.js';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import type { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { Scene } from '@babylonjs/core/scene.js';
import {
    expect,
    it,
    vi
} from 'vitest';

import { CappedFrameLoop } from '@shared/resilience/timing/capped-frame-loop.ts';
import type { GameLayouts } from '../../../../packages/game-assets/layout.ts';

import { computeRelicTerminalPresentationKey } from '../../src/game/scene/neon/compute-relic-terminal-presentation-key.ts';
import { syncAvatars } from '../../src/game/scene/neon/relic-avatars.ts';
import { rebuildFacility } from '../../src/game/scene/neon/relic-facility.ts';
import { createFacilityMaterials } from '../../src/game/scene/neon/relic-materials.ts';
import { updateRelicMeshes, type RelicPickupPrompt } from '../../src/game/scene/neon/relic-relics.ts';
import { syncReviewPlayback, updateReviewPlayback } from '../../src/game/scene/neon/relic-review.ts';
import { RelicSceneInput } from '../../src/game/scene/neon/relic-scene-input.ts';
import { RelicSceneLifecycle, renderRelicFrame } from '../../src/game/scene/neon/relic-scene-lifecycle.ts';
import { RelicSceneRuntime } from '../../src/game/scene/neon/relic-scene-runtime.ts';
import { NEON_ROOM_GRID_SCALE } from '../../src/game/scene/neon/relic-scene-space.ts';
import { updateAvatarPositions } from '../../src/game/scene/neon/update-avatar-positions.ts';

/** These frames check image readiness; scene motion does not advance between them. */
const NO_ELAPSED_TIME_MS = 0;

class FrameDriver implements CappedFrameLoop.Driver {
    nowMs = 0;
    scheduled: (() => void) | undefined;
    start(frame: () => void): void {
        this.scheduled = frame;
    }
    stop(): void {
        this.scheduled = undefined;
    }
    resetTiming(): void {}
    advance(): void {
        this.nowMs += 40;
        this.scheduled?.();
    }
}

interface SceneFixture {
    readonly runtime: RelicSceneRuntime;
    readonly input: RelicSceneRuntime.Input;
    readonly lifecycle: RelicSceneLifecycle;
    readonly driver: FrameDriver;
    readonly frames: { value: number; };
}

it('keeps a terminal frame idle across HUD-only focus changes and redraws camera controls', () => {
    const fixture = createFixture(() => undefined);
    try {
        fixture.lifecycle.start();
        fixture.driver.advance();
        expect(fixture.frames.value).toBe(2);
        fixture.lifecycle.update({ ...fixture.input, focusRoomId: 'hud-event-room' });
        expect(fixture.frames.value, 'HUD-only focus must not invalidate a terminal image').toBe(2);
        fixture.lifecycle.changeCameraMode('overview');
        expect(fixture.frames.value).toBe(3);
        expect(fixture.driver.scheduled).toBeUndefined();
    }
    finally {
        fixture.lifecycle.dispose();
    }
});

it('draws nothing while the page is disconnected, so a slow device has its thread for the way back', () => {
    const fixture = createFixture(() => undefined);
    const live = {
        ...fixture.input,
        snapshot: {
            ...fixture.input.snapshot,
            tournament: { ...fixture.input.snapshot.tournament!, status: 'playing' as const },
            phase: 'planning' as const
        }
    };
    try {
        fixture.lifecycle.start();
        fixture.lifecycle.update(live);
        fixture.driver.advance();
        expect(fixture.driver.scheduled).toBeDefined();
        fixture.lifecycle.update({ ...live, connected: false });
        fixture.driver.advance();
        fixture.driver.advance();
        expect(fixture.driver.scheduled).toBeUndefined();
        fixture.lifecycle.update(live);
        expect(fixture.driver.scheduled).toBeDefined();
    }
    finally {
        fixture.lifecycle.dispose();
    }
});

it('clears a visible nearby pickup when the native attempt becomes cancelled', () => {
    const prompts: (RelicPickupPrompt | undefined)[] = [];
    const fixture = createFixture((prompt) => prompts.push(prompt));
    try {
        fixture.runtime.terminal = false;
        fixture.runtime.terminalKey = undefined;
        fixture.runtime.snapshot.value = {
            ...fixture.input.snapshot,
            tournament: { ...fixture.input.snapshot.tournament!, status: 'playing' },
            phase: 'planning'
        };
        fixture.lifecycle.start();
        const nearby = { relicId: 'badge', name: 'Visitor Badge', value: 1 };
        fixture.runtime.nearbyRelic.value = nearby;
        fixture.input.onPickupPromptChange(nearby);
        fixture.lifecycle.update({
            ...fixture.input,
            snapshot: { ...fixture.input.snapshot, tournament: { ...fixture.input.snapshot.tournament!, status: 'cancelled' }, phase: 'planning' }
        });
        expect(fixture.runtime.nearbyRelic.value).toBeUndefined();
        expect(prompts.at(-1)).toBeUndefined();
        expect(fixture.runtime.inputEnabled.value).toBe(false);
    }
    finally {
        fixture.lifecycle.dispose();
    }
});

it('removes partial input registrations and disposes graphics when listener registration fails', () => {
    const fixture = createFixture(() => undefined);
    const original = window.addEventListener.bind(window);
    const registration = vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
        if (type === 'keyup') {
            throw new Error('listener failure');
        }
        original(type, listener, options);
    });
    try {
        expect(() => fixture.lifecycle.start()).toThrow('listener failure');
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }));
        expect(fixture.runtime.pressedKeys.size).toBe(0);
        expect(fixture.driver.scheduled).toBeUndefined();
        expect(fixture.runtime.scene.isDisposed).toBe(true);
    }
    finally {
        registration.mockRestore();
        fixture.lifecycle.dispose();
    }
});

it('reports current model quality while visible shaders are pending and ignores disabled meshes', async () => {
    const fixture = createFixture(() => undefined, {}, 4096);
    const runtime = fixture.runtime;
    runtime.terminal = false;
    runtime.glow.isEnabled = false;
    try {
        fixture.lifecycle.changeQuality('low');
        const { mesh: visible } = await createReadyBox(runtime.scene, 'visible');
        visible.alwaysSelectAsActiveMesh = true;
        let visibleDrawn = false;
        visible.onAfterRenderObservable.add(() => {
            visibleDrawn = true;
        });
        const disabled = MeshBuilder.CreateBox('disabled', {}, runtime.scene);
        disabled.setEnabled(false);
        let visibleMaterialReady = true;
        vi.spyOn(visible, 'isReady').mockImplementation((completeCheck) => !completeCheck || visibleMaterialReady);
        vi.spyOn(disabled, 'isReady').mockImplementation((completeCheck) => !completeCheck);
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('ready');
        expect(visibleDrawn, 'the first complete intended image actually rendered').toBe(true);
        expect(runtime.scene.getActiveMeshes().data).toContain(visible);
        expect(runtime.canvas.dataset.sceneRenderCount).toBe('1');
        expect(JSON.parse(runtime.canvas.dataset.sceneModels!)).toMatchObject({ quality: 'low' });
        const readyStamp = runtime.canvas.dataset.sceneReadyMs;
        visibleMaterialReady = false;
        fixture.lifecycle.changeQuality('ultra');
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('pending');
        expect(runtime.canvas.dataset.sceneRenderCount).toBe('2');
        expect(runtime.canvas.dataset.sceneReady).toBe('false');
        expect(runtime.canvas.dataset.scenePendingMeshes).toBe('1');
        expect(runtime.canvas.dataset.sceneReadyMs).toBe(readyStamp);
        expect(JSON.parse(runtime.canvas.dataset.sceneModels!)).toMatchObject({ quality: 'ultra' });
        visibleMaterialReady = true;
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('ready');
        expect(runtime.canvas.dataset.sceneRenderCount).toBe('3');
        expect(runtime.canvas.dataset.sceneReady).toBe('true');
        expect(runtime.scene.isReady()).toBe(false);
    }
    finally {
        fixture.lifecycle.dispose();
    }
});

it('accepts each complete current camera frustum while visible membership changes between frames', async () => {
    const fixture = createFixture(() => undefined);
    const runtime = fixture.runtime;
    runtime.glow.isEnabled = false;
    try {
        const material = new StandardMaterial('ready-regions', runtime.scene);
        material.disableLighting = true;
        material.emissiveColor.set(1, 1, 1);
        const left = MeshBuilder.CreateBox('left-region', { size: 4 }, runtime.scene);
        const right = MeshBuilder.CreateBox('right-region', { size: 4 }, runtime.scene);
        left.position.x = -20 * NEON_ROOM_GRID_SCALE;
        right.position.x = 20 * NEON_ROOM_GRID_SCALE;
        left.material = right.material = material;
        const drawn = new Set<string>();
        left.onAfterRenderObservable.add(() => drawn.add(left.name));
        right.onAfterRenderObservable.add(() => drawn.add(right.name));
        await Promise.all([material.forceCompilationAsync(left), material.forceCompilationAsync(right)]);
        aimAtRegion(runtime, -20);
        renderRelicFrame(runtime, NO_ELAPSED_TIME_MS);
        expect(drawn).toEqual(new Set([left.name]));
        for (const roomX of [20, -20, 20]) {
            aimAtRegion(runtime, roomX);
            drawn.clear();
            const result = renderRelicFrame(runtime, NO_ELAPSED_TIME_MS);
            const visible = roomX < 0 ? left : right;
            const hidden = roomX < 0 ? right : left;
            const active = runtime.scene.getActiveMeshes();
            expect(active.data.slice(0, active.length)).toContain(visible);
            expect(active.data.slice(0, active.length)).not.toContain(hidden);
            expect(drawn, 'the current intended geometry actually rendered').toEqual(new Set([visible.name]));
            expect(result, 'a complete frame does not require the previous frustum membership').toBe('ready');
            expect(runtime.canvas.dataset.sceneReady).toBe('true');
        }
        expect(runtime.canvas.dataset.sceneRenderCount).toBe('4');
    }
    finally {
        fixture.lifecycle.dispose();
    }
});

it('keeps a skipped current material pending when it becomes ready only after drawing', async () => {
    const fixture = createFixture(() => undefined);
    const runtime = fixture.runtime;
    runtime.glow.isEnabled = false;
    try {
        await createReadyBox(runtime.scene, 'previous-image');
        renderRelicFrame(runtime, NO_ELAPSED_TIME_MS);
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('ready');
        const readyStamp = runtime.canvas.dataset.sceneReadyMs;
        const count = runtime.renderCount;
        const late = await createReadyBox(runtime.scene, 'late-material');
        late.mesh.position.x = 2;
        let materialAvailable = false;
        let lateMeshDrawn = false;
        const materialReady = late.material.isReadyForSubMesh.bind(late.material);
        vi.spyOn(late.material, 'isReadyForSubMesh').mockImplementation((...args) => materialAvailable && materialReady(...args));
        late.mesh.onAfterRenderObservable.add(() => {
            lateMeshDrawn = true;
        });
        runtime.scene.onAfterDrawPhaseObservable.add(() => {
            materialAvailable = true;
        });
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('pending');
        expect(runtime.scene.getActiveMeshes().data).toContain(late.mesh);
        expect(lateMeshDrawn, 'the unready contributing material skipped its actual draw').toBe(false);
        expect(materialAvailable).toBe(true);
        expect(runtime.canvas.dataset.scenePendingMeshes, 'the material became ready after its skipped draw').toBe('0');
        expect(runtime.canvas.dataset.sceneReady).toBe('false');
        expect(runtime.canvas.dataset.sceneReadyMs).toBe(readyStamp);
        expect(runtime.renderCount).toBe(count + 1);
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('ready');
        expect(lateMeshDrawn).toBe(true);
    }
    finally {
        fixture.lifecycle.dispose();
    }
});

it('does not reuse a successful sample when the next render omits active evaluation', async () => {
    const fixture = createFixture(() => undefined);
    const runtime = fixture.runtime;
    runtime.glow.isEnabled = false;
    try {
        await createReadyBox(runtime.scene, 'visible');
        renderRelicFrame(runtime, NO_ELAPSED_TIME_MS);
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('ready');
        const readyStamp = runtime.canvas.dataset.sceneReadyMs;
        runtime.scene.customRenderFunction = () => undefined;
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('pending');
        expect(runtime.canvas.dataset.sceneReady).toBe('false');
        expect(runtime.canvas.dataset.sceneReadyMs).toBe(readyStamp);
    }
    finally {
        fixture.lifecycle.dispose();
    }
});

it('rejects readiness sampled for a different camera', async () => {
    const fixture = createFixture(() => undefined);
    const runtime = fixture.runtime;
    runtime.glow.isEnabled = false;
    try {
        await createReadyBox(runtime.scene, 'visible');
        renderRelicFrame(runtime, NO_ELAPSED_TIME_MS);
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('ready');
        const otherCamera = new UniversalCamera('other-camera', runtime.camera.position.clone(), runtime.scene);
        otherCamera.setTarget(Vector3.Zero());
        runtime.scene.activeCamera = otherCamera;
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('pending');
        expect(runtime.canvas.dataset.sceneReady).toBe('false');
        runtime.scene.activeCamera = runtime.camera;
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('ready');
    }
    finally {
        fixture.lifecycle.dispose();
    }
});

it('rejects a failed render sample when the next attempt has no current evaluation', async () => {
    const fixture = createFixture(() => undefined);
    const runtime = fixture.runtime;
    runtime.glow.isEnabled = false;
    try {
        await createReadyBox(runtime.scene, 'visible');
        renderRelicFrame(runtime, NO_ELAPSED_TIME_MS);
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('ready');
        let failDraw = true;
        runtime.scene.onBeforeDrawPhaseObservable.add(() => {
            if (failDraw) {
                failDraw = false;
                throw new Error('draw failure');
            }
        });
        const count = runtime.renderCount;
        expect(() => renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toThrow('draw failure');
        expect(runtime.renderCount).toBe(count);
        const original = runtime.scene.customRenderFunction;
        runtime.scene.customRenderFunction = () => undefined;
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('pending');
        expect(runtime.canvas.dataset.sceneReady).toBe('false');
        runtime.scene.customRenderFunction = original;
        expect(renderRelicFrame(runtime, NO_ELAPSED_TIME_MS)).toBe('ready');
        fixture.lifecycle.dispose();
        expect(runtime.scene.isDisposed).toBe(true);
    }
    finally {
        fixture.lifecycle.dispose();
    }
});

it('turns relics and the pulse by at most the 45 ms motion step in a frame that comes after a long GPU stall', () => {
    const [stepMotion, stallMotion] = [MOTION_STEP_LIMIT_MS, 5000].map((frameTimeMs) => {
        const fixture = createFixture(() => undefined);
        try {
            showPlanningRelic(fixture.runtime);
            renderRelicFrame(fixture.runtime, frameTimeMs);
            return {
                spin: fixture.runtime.relics.get('badge')?.root.rotation.y,
                pulse: fixture.runtime.pulsePhase.value
            };
        }
        finally {
            fixture.lifecycle.dispose();
        }
    });
    expect(stepMotion?.spin).toBeGreaterThan(0);
    expect(stallMotion).toEqual(stepMotion);
});

const MOTION_STEP_LIMIT_MS = 45;

function showPlanningRelic(runtime: RelicSceneRuntime): void {
    runtime.terminal = false;
    runtime.snapshot.value = {
        ...runtime.snapshot.value,
        tournament: null,
        phase: 'planning',
        map: [{ id: 'vault', name: 'Vault', kind: 'entrance', x: 0, z: 0, neighbors: [] }],
        relics: [{ id: 'badge', name: 'Visitor Badge', value: 1, roomId: 'vault' }]
    };
    runtime.relics.set('badge', {
        relicId: 'badge',
        roomId: 'vault',
        root: new TransformNode('badge', runtime.scene),
        parts: [],
        label: MeshBuilder.CreatePlane('badge-label', {}, runtime.scene),
        labelTexture: new DynamicTexture('badge-label-texture', 8, runtime.scene),
        labelMaterial: new StandardMaterial('badge-label-material', runtime.scene),
        baseY: 0
    });
}

interface ReadyBox {
    readonly mesh: Mesh;
    readonly material: StandardMaterial;
}

async function createReadyBox(scene: Scene, name: string): Promise<ReadyBox> {
    const mesh = MeshBuilder.CreateBox(name, {}, scene);
    const material = new StandardMaterial(`${name}-material`, scene);
    material.disableLighting = true;
    material.emissiveColor.set(1, 1, 1);
    mesh.material = material;
    await material.forceCompilationAsync(mesh);
    return { mesh, material };
}

function aimAtRegion(runtime: RelicSceneRuntime, roomX: number): void {
    runtime.terminal = false;
    runtime.snapshot.value = {
        ...runtime.snapshot.value,
        tournament: null,
        map: [{ id: `region-${roomX}`, name: 'Region', kind: 'entrance', x: roomX, z: 0, neighbors: [] }]
    };
    runtime.camera.position.set(roomX * NEON_ROOM_GRID_SCALE - 22, 40, -35);
}

function createFixture(
    onPickupPromptChange: RelicSceneRuntime.Input['onPickupPromptChange'],
    layouts: GameLayouts = {},
    maxTextureSize = 512
): SceneFixture {
    const input: RelicSceneRuntime.Input = {
        canvas: document.createElement('canvas'),
        snapshot: createFinishedSnapshot(),
        localPlayerId: undefined,
        selectedRoomId: undefined,
        primedAction: undefined,
        focusRoomId: undefined,
        inputEnabled: true,
        rtcReady: false,
        connected: true,
        reviewDirector: false,
        onSelectRoom: () => undefined,
        onPrimeAction: () => undefined,
        onPickupRelic: () => undefined,
        onReviewPlaybackComplete: () => undefined,
        onPromptChange: () => undefined,
        onPickupPromptChange,
        onCameraModeChange: () => undefined
    };
    const engine = new NullEngine();
    engine.getCaps().maxTextureSize = maxTextureSize;
    const scene = new Scene(engine);
    const camera = new UniversalCamera('camera', Vector3.Zero(), scene);
    const runtime = new RelicSceneRuntime(input, {
        canvas: input.canvas,
        engine,
        scene,
        camera,
        materials: createFacilityMaterials(scene),
        modelFiles: {
            'rallar-explorer': [],
            'signal-pillar': [{ file: 'pillar.glb', heightMetres: 4.8, textureSize: 512, bytes: 100, textureBytes: 0, clipSeconds: {} }]
        },
        layouts,
        firstPersonRig: { root: new TransformNode('visor', scene) },
        initialCameraMode: 'overview',
        reducedMotion: false
    });
    runtime.terminalKey = computeRelicTerminalPresentationKey(input.snapshot);
    runtime.terminal = true;
    const driver = new FrameDriver();
    const frames = { value: 0 };
    const loop = new CappedFrameLoop({
        driver,
        nowMs: () => driver.nowMs,
        reportError: (error) => {
            throw error;
        },
        renderFrame: () => {
            frames.value += 1;
            return 'ready';
        }
    }, { frameIntervalMs: 40 });
    loop.start();
    const lifecycle = new RelicSceneLifecycle(runtime, loop, new RelicSceneInput(runtime));
    return { runtime, input, lifecycle, driver, frames };
}

function createFinishedSnapshot(): RelicSceneRuntime.Input['snapshot'] {
    return {
        tournament: {
            binding: {
                tournamentRef: { applicationId: 'relic', workspaceId: 'test', tournamentId: 'cup' },
                slot: 'semifinal-1',
                attemptId: 'attempt',
                gameId: 'game',
                rulesId: 'relic-native-10-rounds-v1',
                roomRef: { applicationId: 'relic', workspaceId: 'test', groupId: 'room' },
                principalIds: ['alice', 'bob']
            },
            status: 'finished'
        },
        protocolVersion: 1,
        gameId: 'game',
        roomId: 'room',
        phase: 'finished',
        round: 1,
        maxRounds: 10,
        createdAtEpochMs: 1,
        updatedAtEpochMs: 2,
        roundTimeLimitMs: 60000,
        map: [],
        relics: [],
        players: [],
        events: [],
        roomInvestigations: [],
        submittedPlayerIds: [],
        winnerIds: []
    };
}

it.each(
    [
        ['hall', 750, 'Interact'],
        ['vault', 750, undefined],
        ['missing', 750, undefined],
        ['hall', 0, undefined]
    ] as const
)('signals a journey from %s over %i ms only once and only if moving', (fromRoomId, durationMs, action) => {
    const { runtime, lifecycle } = createFixture(() => undefined);
    try {
        showVaultHunters(runtime, 'alice');
        const event = {
            id: 'arrive',
            round: 1,
            type: 'player_moved',
            message: 'Alice moved to the vault.',
            tone: 'neutral',
            createdAtEpochMs: 1,
            animationCue: { type: 'camera_move', playerId: 'alice', roomId: 'vault', fromRoomId, durationMs }
        } as const;
        runtime.snapshot.value = {
            ...runtime.snapshot.value,
            phase: 'review',
            map: [...runtime.snapshot.value.map, { id: 'hall', name: 'Hall', kind: 'hallway', x: 1, z: 0, neighbors: ['vault'] }],
            events: [event, event]
        };
        const alice = runtime.avatars.get('alice')!;
        syncReviewPlayback(runtime, runtime.snapshot.value);
        updateReviewPlayback(runtime);
        expect(alice.action).toBe(action);
        expect(runtime.avatars.get('bob')?.action).toBeUndefined();
        renderRelicFrame(runtime, 16);
        syncReviewPlayback(runtime, runtime.snapshot.value);
        updateReviewPlayback(runtime);
        expect(alice.action).toBeUndefined();
        runtime.review.cueStartedAtMs = performance.now() - 1000;
        updateReviewPlayback(runtime);
        expect(runtime.review.completed).toBe(true);
    }
    finally {
        lifecycle.dispose();
    }
});

it('keeps the scout on the remote hunter as the local viewpoint changes and players leave', () => {
    const { runtime, lifecycle } = createFixture(() => undefined);
    showVaultHunters(runtime, 'bob');
    const drawing = mockLabelCanvas();
    try {
        const actors = runtime.models.diagnostics().placements;
        expect(actors.map((placement) => placement.id).sort()).toEqual(['rallar-explorer', 'rallar-scout']);
        const alice = runtime.avatars.get('alice')!;
        syncAvatars(runtime, runtime.snapshot.value);
        expect(runtime.avatars.get('alice')!.explorer).toBe(alice.explorer);
        runtime.localPlayerId.value = 'alice';
        syncAvatars(runtime, {
            ...runtime.snapshot.value,
            players: runtime.snapshot.value.players.filter((player) => player.playerId === 'alice')
        });
        expect(runtime.models.diagnostics().placements).toMatchObject([{ id: 'rallar-explorer' }]);
        expect(runtime.avatars.get('alice')!.root).toBe(alice.root);
    }
    finally {
        drawing.mockRestore();
        lifecycle.dispose();
    }
});

it('shows the local hunter in tactical review and restores the selected visor when the cue ends', () => {
    const fixture = createFixture(() => undefined);
    const { runtime } = fixture;
    try {
        showVaultHunters(runtime, 'alice');
        runtime.cameraMode.value = 'first-person';
        runtime.snapshot.value = {
            ...runtime.snapshot.value,
            phase: 'review',
            events: [{
                id: 'search',
                round: 1,
                type: 'player_searched',
                message: 'Alice searched the vault.',
                tone: 'mystery',
                createdAtEpochMs: 1,
                animationCue: { type: 'search_altar', playerId: 'alice', roomId: 'vault', durationMs: 700 }
            }]
        };
        syncReviewPlayback(runtime, runtime.snapshot.value);
        renderRelicFrame(runtime, 16);
        const hunter = runtime.avatars.get('alice');
        expect(runtime.camera.position.y).toBeGreaterThan(12);
        expect(hunter?.feet.isEnabled()).toBe(true);
        expect(runtime.firstPersonRig.root.isEnabled()).toBe(false);

        runtime.review.cueStartedAtMs = performance.now() - 1000;
        renderRelicFrame(runtime, 16);
        expect(runtime.review.completed).toBe(true);
        expect(hunter?.feet.isEnabled()).toBe(false);
        expect(runtime.firstPersonRig.root.isEnabled()).toBe(true);
    }
    finally {
        fixture.lifecycle.dispose();
    }
});

it.each(
    [
        ['alice', 'bob', undefined],
        ['bob', 'alice', undefined],
        ['alice', 'bob', 0],
        ['bob', 'alice', 0],
        ['bob', 'alice', 3]
    ] as const
)('separates %s from %s on the same pad with peer x offset %s', (local, remote, offset) => {
    const fixture = createFixture(() => undefined);
    const { runtime } = fixture;
    try {
        showVaultHunters(runtime, local);
        const now = Date.now();
        if (offset !== undefined) {
            runtime.motion.buffer.push({
                entityId: remote,
                observedAtEpochMs: now,
                seq: 1,
                position: [offset, 0.65, 0],
                metadata: { roomId: 'vault', phase: 'idle', senderPeerId: remote, playerId: remote, sentAtEpochMs: now }
            });
        }
        for (let frame = 0; frame < 30; frame++) {
            updateAvatarPositions(runtime);
        }
        const hunter = runtime.avatars.get(local);
        const peer = runtime.avatars.get(remote);
        if (!hunter || !peer) {
            throw new Error('Both hunters should occupy the vault');
        }
        updateRelicMeshes(runtime, 0);
        expect(runtime.nearbyRelic.value?.relicId).toBe('badge');
        expect(runtime.roamOffset.asArray()).toEqual([0, 0, 0]);
        const here = hunter.feet.computeWorldMatrix(true).getTranslation();
        const there = peer.feet.computeWorldMatrix(true).getTranslation();
        expect(here.x).toBeCloseTo(0);
        expect(here.z).toBeCloseTo(0);
        expect(Vector3.Distance(here, there)).toBeGreaterThan(1.7);
        expect(there.x).toBeCloseTo(offset ? offset : Math.cos(2.35) * 1.78);
        expect(there.z).toBeCloseTo(offset ? 0 : Math.sin(2.35) * 1.78);
        if (offset !== undefined) {
            expect(runtime.motion.buffer.sample(remote, now)?.position).toEqual([offset, 0.65, 0]);
            expect(runtime.motion.diagnostics.lastEstimateMode).toBeDefined();
        }
    }
    finally {
        fixture.lifecycle.dispose();
    }
});

function showVaultHunters(runtime: RelicSceneRuntime, local: string): void {
    showPlanningRelic(runtime);
    runtime.localPlayerId.value = local;
    runtime.snapshot.value = {
        ...runtime.snapshot.value,
        players: ['alice', 'bob'].map((playerId) => ({
            playerId,
            username: playerId,
            characterId: 'kael-ironstride',
            roomId: 'vault',
            health: 3,
            defeated: false,
            escaped: false,
            score: 0,
            relicIds: []
        }))
    };
    const labelContext = mockLabelCanvas();
    try {
        syncAvatars(runtime, runtime.snapshot.value);
    }
    finally {
        labelContext.mockRestore();
    }
}

function mockLabelCanvas() {
    const labelContext = vi.spyOn(DynamicTexture.prototype, 'getContext');
    vi.mocked(DynamicTexture.prototype.getContext, { partial: true }).mockReturnValue({
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        fillText: vi.fn(),
        measureText: () => ({
            width: 12,
            actualBoundingBoxLeft: 0,
            actualBoundingBoxRight: 12,
            actualBoundingBoxAscent: 8,
            actualBoundingBoxDescent: 2
        })
    });
    return labelContext;
}

const pillar = { model: 'signal-pillar', yaw: 0, scale: 1.17 };
const east = { ...pillar, id: 'east', anchor: 'East', translation: [5.85, 0, -5.86] } as const;
const west = { ...pillar, id: 'west', anchor: 'West', translation: [-5.85, 0, -5.86] } as const;
const moved = { ...west, translation: [-2, 1, -4], yaw: Math.PI / 2, scale: 2 } as const;

it('lights the vault with the selected bay palette', () => {
    const environment = { sky: '#AECBDD', ground: '#113344', key: '#FECEAB' };
    const { runtime, lifecycle } = createFixture(() => undefined, { 'vault-bay': { placements: [east, west], environment } });
    try {
        const sky = runtime.scene.getLightByName('neon-dystopia-hemi');
        expect(sky?.diffuse.toHexString()).toBe(environment.sky);
        expect(sky instanceof HemisphericLight && sky.groundColor.toHexString()).toBe(environment.ground);
        expect(runtime.scene.getLightByName('neon-dystopia-key')?.diffuse.toHexString()).toBe(environment.key);
    }
    finally {
        lifecycle.dispose();
    }
});

it.each([
    { name: 'reference', bay: [east, west], westPose: [-5.85, 0.2, 5.86, 1.17, 0] },
    { name: 'relocated', bay: [east, moved], westPose: [-2, 1.2, 4, 0, 2] },
    { name: 'missing', bay: undefined, westPose: undefined }
])('preserves each search target with a $name vault bay', ({ bay, westPose }) => {
    const { runtime, lifecycle } = createFixture(() => undefined, bay ? { 'vault-bay': { placements: bay } } : {});
    const drawing = mockLabelCanvas();
    try {
        rebuildFacility(runtime, {
            ...runtime.snapshot.value,
            map: [
                { id: 'vault', name: 'Vault', kind: 'entrance', x: 0, z: 0, neighbors: [] },
                { id: 'hall', name: 'Hall', kind: 'hallway', x: 2, z: 0, neighbors: [] }
            ]
        });
        const pillars = runtime.scene.transformNodes.filter((node) => node.name === 'West' || node.name === 'East');
        expect(pillars).toHaveLength(westPose ? 4 : 0);
        for (const [roomId, room] of runtime.rooms) {
            const x = roomId === 'vault' ? 0 : 30.4;
            const kiosk = room.root.getChildMeshes().find((mesh) => mesh.metadata?.primeAction === 'search' && !mesh.visibility);
            expect(kiosk?.isPickable).toBe(true);
            expect(kiosk?.metadata.roomId).toBe(roomId);
            expect(kiosk?.computeWorldMatrix(true).getTranslation().asArray()).toEqual(
                [expect.closeTo(x + 4.1), expect.closeTo(1.7), expect.closeTo(2.85)]
            );
            if (westPose) {
                const poses = pillars.filter((node) => node.isDescendantOf(room.root)).map((node) => {
                    const { m } = node.computeWorldMatrix(true);
                    return [m[12] - x, m[13], m[14], m[0], m[2]];
                });
                expect(poses).toEqual(expect.arrayContaining(
                    [westPose, [5.85, 0.2, 5.86, 1.17, 0]].map((pose) => pose.map((n) => expect.closeTo(n, 4)))
                ));
            }
        }
        if (!westPose) {
            expect(runtime.models.diagnostics().failures).toEqual([expect.stringContaining('vault-bay')]);
        }
    }
    finally {
        drawing.mockRestore();
        lifecycle.dispose();
    }
});

it('measures live vault draws independently of motion steps and discards terminal intervals', () => {
    const cores = vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(8);
    const { runtime, lifecycle } = createFixture(() => undefined, {}, 2048);
    let now = 0;
    function draw(count: number, intervalMs: number): void {
        for (let frame = 0; frame < count; frame++) {
            now += intervalMs;
            renderRelicFrame(runtime, 16.7, now);
        }
    }
    try {
        showPlanningRelic(runtime);
        draw(61, 33.4);
        expect(runtime.models.quality).toBe('high');
        draw(20, 50);
        runtime.terminal = true;
        draw(42, 50);
        runtime.terminal = false;
        draw(21, 50);
        expect(runtime.models.quality).toBe('high');
        draw(20, 50);
        expect(runtime.models.quality).toBe('medium');
        draw(120, 33.4);
        expect(runtime.models.quality).toBe('high');
        lifecycle.changeQuality('medium');
        draw(50, 50);
        expect(runtime.models.quality).toBe('medium');
    }
    finally {
        cores.mockRestore();
        lifecycle.dispose();
    }
});
