// @vitest-environment happy-dom
import { InstantiatedEntries } from '@babylonjs/core/assetContainer.js';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Scene } from '@babylonjs/core/scene.js';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';
import { compareTestDeadline } from '../shared-web/compare-test-deadline.ts';

import { FALLBACK_ARENA_LAYOUT } from '@ar-eye-hunter/arena-layout.ts';
import { createInitialArenaState, toArenaSnapshot } from '@ar-eye-hunter/simulation.ts';
import { createTournamentArena, type TournamentArena } from '@ar-eye-hunter/tournament-arena.ts';
import { AdaptiveModels } from '../../game-assets/adaptive-models.ts';
import { SceneModel } from '../../game-assets/scene-models.ts';

import { createDefaultArenaAudioSettings } from '../../../apps/ar-eye-hunter-v1/src/game/arena-audio.ts';
import { createDefaultMobileControlSettings } from '../../../apps/ar-eye-hunter-v1/src/game/mobile-input.ts';
import type { BabylonArenaProps } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-contracts.ts';
import { createEyeBeamWindup } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-effects.ts';
import { ArenaSceneRuntime } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-runtime.ts';
import { applyLook } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-step.ts';
import { ArenaTouchInput } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-touch-input.ts';
import { createArenaWorld } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-world-view.ts';
import type { ArenaTournamentClient } from '../../../apps/ar-eye-hunter-v1/src/game/tournament/arena-tournament-client.ts';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(() => vi.restoreAllMocks());

function stubCanvasDrawing() {
    vi.mocked(vi.spyOn(HTMLCanvasElement.prototype, 'getContext'), { partial: true }).mockReturnValue({
        clearRect: () => {},
        fillRect: () => {},
        strokeRect: () => {},
        fillText: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        stroke: () => {}
    });
}

class PreviewFixture {
    now = 1_000;
    readonly engine = new NullEngine();
    readonly canvas = document.createElement('canvas');
    readonly props = { current: previewProps() };
    readonly runtime: ArenaSceneRuntime;

    constructor(maxTextureSize = 512) {
        this.engine.getCaps().maxTextureSize = maxTextureSize;
        stubCanvasDrawing();
        this.runtime = new ArenaSceneRuntime({
            canvas: this.canvas,
            engine: this.engine,
            props: this.props,
            mobileSettings: createDefaultMobileControlSettings(),
            audioSettings: createDefaultArenaAudioSettings(),
            clock: { nowEpochMs: () => this.now, nowMonotonicMs: () => this.now, compareDeadline: compareTestDeadline(() => this.now) },
            tabStorage: sessionStorage
        });
        // NullEngine has no shader compiler; browser coverage checks actual material readiness.
        vi.spyOn(this.runtime.scene, 'isReady').mockReturnValue(true);
        this.runtime.start();
    }

    frames(count: number, intervalMs = 20): void {
        for (let index = 0; index < count; index++) {
            this.now += intervalMs;
            for (const frame of [...this.engine.activeRenderLoops]) {
                frame();
            }
        }
    }

    dispose(): void {
        this.runtime.stop();
        this.engine.dispose();
    }
}

it('draws no arena its page is disconnected from, and plays on once back in it', () => {
    const fixture = new PreviewFixture();
    try {
        fixture.props.current = { ...fixture.props.current, roomId: 'room', roomReady: true };
        fixture.runtime.refreshPresentation();
        const playing = fixture.runtime.scene.getFrameId();
        fixture.frames(3);
        expect(fixture.runtime.scene.getFrameId()).toBe(playing + 3);

        fixture.props.current = { ...fixture.props.current, roomReady: false, rejoining: true };
        fixture.runtime.refreshPresentation();
        fixture.frames(1);
        const disconnected = fixture.runtime.scene.getFrameId();
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
        fixture.frames(500);
        expect(fixture.runtime.scene.getFrameId()).toBe(disconnected);

        const position = fixture.runtime.localPlayer.position;
        fixture.props.current = { ...fixture.props.current, roomReady: true, rejoining: false };
        fixture.runtime.refreshPresentation();
        fixture.frames(3);
        expect(fixture.runtime.scene.getFrameId()).toBeGreaterThan(disconnected);
        expect(fixture.runtime.localPlayer.position).toEqual(position);
    }
    finally {
        fixture.dispose();
    }
});

it('aims a native touch shot from the latest accepted targets before another frame renders', () => {
    const fixture = new PreviewFixture();
    const controls: ArenaTournamentClient.Controls[] = [];
    try {
        vi.spyOn(fixture.engine, 'getRenderingCanvas').mockReturnValue(fixture.canvas);
        vi.spyOn(fixture.canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1280, 720));
        const initial = createTournamentArena({
            gameId: 'game',
            principalIds: ['one', 'two'],
            seed: 44,
            startedAtEpochMs: 1000,
            durationMs: 60000
        });
        const state: TournamentArena = {
            ...initial,
            arena: {
                ...initial.arena,
                layout: { ...initial.arena.layout, props: [] },
                targets: [{ ...initial.arena.targets[0], position: [-45, 1.72, -25], velocity: [0, 0, 0] }]
            }
        };
        const tournament = {
            snapshot: { ...cancelledTournament().snapshot, status: 'playing' as const, state },
            sendControls: (input: ArenaTournamentClient.Controls) => controls.push(input)
        };
        fixture.props.current = { ...fixture.props.current, localSessionId: 'one', roomId: 'room', tournament };
        fixture.runtime.refreshPresentation();
        fixture.frames(2);
        controls.length = 0;
        fixture.props.current = {
            ...fixture.props.current,
            tournament: {
                ...tournament,
                snapshot: {
                    ...tournament.snapshot,
                    state: { ...state, arena: { ...state.arena, targets: [{ ...state.arena.targets[0], position: [-44, 1.72, -25] }] } }
                }
            }
        };
        fixture.canvas.dispatchEvent(
            new PointerEvent('pointerdown', {
                pointerType: 'touch',
                clientX: 640,
                clientY: 360,
                button: 0
            })
        );
        expect(controls).toHaveLength(1);
        expect(controls[0].controls.fire).toBe(true);
        expect(controls[0].yaw).toBeCloseTo(Math.atan2(1, 20));
    }
    finally {
        fixture.dispose();
    }
});

describe('untouched arena preview', () => {
    it.each(['stopped', 'terminal'])('rejects real touch controls and look changes after the scene is %s', async (boundary) => {
        const fixture = new PreviewFixture();
        const element = document.createElement('div');
        const root = createRoot(element);
        const touch = new ArenaTouchInput({ runtimeRef: { current: fixture.runtime }, localColor: '#00ff88', onStickChange: () => {} });
        try {
            fixture.frames(10);
            if (boundary === 'stopped') {
                fixture.runtime.stop();
            }
            else {
                fixture.props.current = { ...fixture.props.current, tournament: cancelledTournament() };
            }
            const before = fixture.runtime.localPlayer;
            const effects = fixture.runtime.createdEffectCount;
            await act(async () =>
                root.render(
                    createElement(
                        'div',
                        null,
                        createElement('button', { onPointerDown: touch.onScanDown }, 'Scan'),
                        createElement('div', { onPointerDown: touch.onMovePointerDown }, 'Move'),
                        createElement('div', { onPointerDown: touch.onLookPointerDown }, 'Look')
                    )
                )
            );
            for (const control of element.querySelectorAll('button, div div')) {
                await act(async () => {
                    control.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
                });
            }
            applyLook(fixture.runtime, 0.1, 0.2);
            expect(fixture.runtime.input.altFire).toBe(false);
            expect(fixture.runtime.touchState.movePointerId).toBeUndefined();
            expect(fixture.runtime.touchState.lookPointerId).toBeUndefined();
            expect(fixture.runtime.localPlayer.yaw).toBe(before.yaw);
            expect(fixture.runtime.localPlayer.pitch).toBe(before.pitch);
            expect(fixture.runtime.createdEffectCount).toBe(effects);
        }
        finally {
            await act(async () => root.unmount());
            fixture.dispose();
        }
    });
    it('fires a held offline control after preview interaction without enabling network publication', () => {
        const fixture = new PreviewFixture();
        try {
            fixture.frames(10);
            fixture.runtime.beginInteraction();
            fixture.runtime.input.fire = true;
            fixture.frames(2);
            expect(fixture.runtime.shotSeqRef.current).toBeGreaterThan(0);
            expect(fixture.runtime.simulation.canPublish()).toBe(false);
        }
        finally {
            fixture.dispose();
        }
    });
    it('keeps zero look samples idle and wakes fine aiming and pulse controls with fresh timing', () => {
        const fixture = new PreviewFixture();
        try {
            fixture.frames(10);
            applyLook(fixture.runtime, 0, 0);
            expect(fixture.engine.activeRenderLoops).toHaveLength(0);
            fixture.now += 60_000;
            applyLook(fixture.runtime, 0.1, -0.1);
            expect(fixture.runtime.localPlayer.yaw).toBeCloseTo(0.1);
            expect(fixture.runtime.localPlayer.pitch).toBeCloseTo(-0.1);
            expect(fixture.engine.activeRenderLoops).toHaveLength(1);
            fixture.runtime.pulse('jump', 120);
            expect(fixture.runtime.input.jump).toBe(true);
            fixture.frames(1);
            expect(fixture.runtime.localPlayer.position[1]).toBeGreaterThan(1.72);
        }
        finally {
            fixture.dispose();
        }
    });
    it('settles after ready drawing and ignores unrelated props until resize or game input', () => {
        const fixture = new PreviewFixture();
        try {
            fixture.frames(10);
            expect(fixture.runtime.scene.isReady()).toBe(true);
            expect(fixture.engine.activeRenderLoops).toHaveLength(0);
            const frame = fixture.runtime.scene.getFrameId();
            fixture.props.current = { ...fixture.props.current, presenceNotices: [] };
            fixture.runtime.refreshPresentation();
            fixture.frames(3);
            expect(fixture.runtime.scene.getFrameId()).toBe(frame);
            const preview = fixture.runtime.arenaState;
            fixture.now += 60_000;
            window.dispatchEvent(new Event('resize'));
            fixture.frames(3);
            expect(fixture.runtime.scene.getFrameId()).toBe(frame + 1);
            expect(fixture.runtime.arenaState.revision).toBe(preview.revision);
            expect(fixture.runtime.arenaState.wave).toEqual(preview.wave);
            expect(fixture.runtime.arenaState.attacks).toEqual(preview.attacks);
            expect(fixture.engine.activeRenderLoops).toHaveLength(0);
        }
        finally {
            fixture.dispose();
        }
    });

    it('keeps Ops typing idle and resumes offline movement with fresh timing on a game key', () => {
        const fixture = new PreviewFixture();
        const field = document.createElement('input');
        document.body.append(field);
        try {
            fixture.frames(10);
            field.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }));
            fixture.frames(2);
            expect(fixture.engine.activeRenderLoops).toHaveLength(0);
            expect(fixture.runtime.input.moveZ).toBe(0);
            fixture.now += 60_000;
            const before = fixture.runtime.localPlayer.position;
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
            fixture.frames(2);
            const after = fixture.runtime.localPlayer.position;
            expect(after[2]).toBeGreaterThan(before[2]);
            expect(after[2] - before[2]).toBeLessThan(1);
            window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
            fixture.frames(2);
            expect(fixture.engine.activeRenderLoops).toHaveLength(1);
        }
        finally {
            field.remove();
            fixture.dispose();
        }
    });

    it.each(['joining', 'spectating'])('keeps %s scenes live without requiring a local interaction', (mode) => {
        const fixture = new PreviewFixture();
        try {
            fixture.frames(10);
            fixture.props.current = { ...fixture.props.current, roomId: mode === 'joining' ? 'room' : undefined, spectating: mode === 'spectating' };
            fixture.runtime.refreshPresentation();
            fixture.frames(2);
            expect(fixture.engine.activeRenderLoops).toHaveLength(1);
            const queued = fixture.engine.activeRenderLoops[0];
            fixture.runtime.stop();
            const frame = fixture.runtime.scene.getFrameId();
            queued();
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
            expect(fixture.runtime.scene.getFrameId()).toBe(frame);
            expect(fixture.engine.activeRenderLoops).toHaveLength(0);
        }
        finally {
            fixture.dispose();
        }
    });
});

function cancelledTournament(): NonNullable<BabylonArenaProps['tournament']> {
    return {
        snapshot: {
            binding: {
                tournamentRef: { applicationId: 'arena', workspaceId: 'test', tournamentId: 'cup' },
                roomRef: { applicationId: 'arena', workspaceId: 'test', groupId: 'room' },
                slot: 'semifinal-1',
                attemptId: 'attempt',
                gameId: 'game',
                rulesId: 'ar-eye-native-60s-v1',
                principalIds: ['one', 'two']
            },
            status: 'cancelled',
            state: null,
            attemptRevision: 1,
            observedAtEpochMs: 1_000
        },
        sendControls: () => {}
    };
}

function previewProps(): BabylonArenaProps {
    const snapshot = toArenaSnapshot(createInitialArenaState(44, 1_000), undefined, 1_000);
    return {
        localSessionId: undefined,
        localUsername: 'local',
        localColor: '#00ff88',
        roomId: undefined,
        roomReady: false,
        rejoining: false,
        networkEnabled: false,
        spectating: false,
        authority: { roomId: undefined, sessionId: undefined, epoch: undefined, local: false, fresh: false, freshUntilEpochMs: 0 },
        linkState: { tone: 'live', label: 'Preview', detail: '', playerCount: 1, actionNeeded: false },
        presenceNotices: [],
        remotePlayers: new Map(),
        remoteShots: [],
        remotePlayerHits: [],
        remoteEvents: [],
        getArenaSnapshot: () => snapshot,
        onLocalPose: () => {},
        onLocalShot: () => {},
        onPlayerHitIntent: () => {},
        onPickupIntent: () => {},
        onLocalCombatChange: () => {},
        onLocalPlayerChange: () => {},
        onArenaSnapshot: () => false
    };
}

it('keeps attack warnings visible without surrounding the local eye with geometry', () => {
    const fixture = new PreviewFixture();
    try {
        fixture.frames(10);
        const { runtime } = fixture;
        createEyeBeamWindup(runtime, {
            id: 'warning',
            targetId: 'eye',
            targetSessionId: 'local',
            origin: [-45, 3, -20],
            aimPoint: [-45, 1.72, -45],
            range: 40,
            damage: 8,
            coneRadians: 0.06,
            startsAtEpochMs: 1200,
            firesAtEpochMs: 2000,
            expiresAtEpochMs: 2400,
            revision: 1
        }, fixture.now);
        const { meshes } = runtime.transientEffects.at(-1)!;
        expect(meshes.some((mesh) => mesh.isEnabled() && mesh.isVisible)).toBe(true);
        for (const mesh of meshes) {
            mesh.computeWorldMatrix(true);
            expect(mesh.getBoundingInfo().boundingBox.intersectsPoint(runtime.camera.position)).toBe(false);
        }
    }
    finally {
        fixture.dispose();
    }
});

it.each([
    { initialDelayMs: 20, intervalMs: 20 },
    { initialDelayMs: 60_000, intervalMs: 400 }
])('greets on the first moving frame and settles after 1.6 seconds at $intervalMs ms per frame', ({ initialDelayMs, intervalMs }) => {
    const greetings: string[] = [];
    const seconds = new Map<string, number>();
    const place = AdaptiveModels.prototype.place;
    vi.spyOn(AdaptiveModels.prototype, 'place').mockImplementation(function (this: AdaptiveModels, id, parent) {
        if (id !== 'rallar-explorer') {
            return place.call(this, id, parent);
        }
        const model = new SceneModel(id, new InstantiatedEntries(), parent);
        return {
            model,
            level: 0,
            error: undefined,
            attachItem: () => false,
            baseClip: undefined,
            interactions: 0,
            dispose: () => model.dispose(),
            update({ elapsedSeconds, action }) {
                const elapsed = seconds.get(parent.name) ?? 0;
                if (action === 'Interact') {
                    expect(elapsed).toBe(0);
                    expect(elapsedSeconds).toBeGreaterThan(0);
                    greetings.push(parent.name);
                }
                seconds.set(parent.name, elapsed + elapsedSeconds);
            }
        };
    });
    const fixture = new PreviewFixture();
    try {
        fixture.frames(1, initialDelayMs);
        expect(greetings).toHaveLength(1);
        expect(fixture.engine.activeRenderLoops).toHaveLength(1);
        fixture.frames(1600 / intervalMs, intervalMs);
        expect(greetings).toHaveLength(1);
        expect([...seconds.values()]).toEqual([expect.closeTo(1.6), expect.closeTo(1.6)]);
        expect(fixture.engine.activeRenderLoops).toHaveLength(0);
    }
    finally {
        fixture.dispose();
    }
});

it('shows a scenic pair only in preview and retires their placements before play', () => {
    const fixture = new PreviewFixture();
    try {
        fixture.frames(10);
        const { runtime } = fixture;
        const explorers = () => runtime.modelView.models.diagnostics().placements.filter((entry) => entry.id === 'rallar-explorer');
        expect(explorers()).toHaveLength(2);
        expect(runtime.avatars.size).toBe(0);
        runtime.beginInteraction();
        fixture.frames(1);
        expect(explorers()).toHaveLength(0);
    }
    finally {
        fixture.dispose();
    }
});

const pillar = { model: 'signal-pillar', yaw: 0.45, scale: 1.5 };
const beacon = { id: 'beacon-1', anchor: 'Light', model: 'atlas-beacon', yaw: 0, scale: 1, translation: [18, 0, -6] } as const;

it.each([
    { width: 120, offset: 12, expected: [12, 8.375, -9], shadow: [18, 0.016, 6] },
    { width: 80, offset: 12, expected: [8, 8.375, -6], shadow: [12, 0.016, 4] },
    { width: 80, offset: -6, expected: [-4, 8.375, -6], shadow: [12, 0.016, 4] },
    { width: 80, offset: undefined, expected: undefined, shadow: undefined }
])('binds only selected lane decorations at width $width with pillar X $offset', ({ width, offset, expected, shadow }) => {
    stubCanvasDrawing();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const models = new AdaptiveModels(scene, {
        files: {
            'signal-pillar': [{ file: 'pillar.glb', heightMetres: 4.8, textureSize: 512, bytes: 100, textureBytes: 0, clipSeconds: {} }],
            'atlas-beacon': [{ file: 'beacon.glb', heightMetres: 2.93, textureSize: 256, bytes: 100, textureBytes: 0, clipSeconds: {} }]
        },
        baseUrl: '/',
        quality: 'auto',
        fetch,
        requestRedraw: () => {}
    });
    const layout = { ...FALLBACK_ARENA_LAYOUT, halfSize: width / 2 };
    const lanes = offset === undefined ? undefined : {
        environment: { sky: '#EDF4FF', ground: '#554433', key: '#FEDCAB' },
        referenceSpanMetres: 120,
        placements: [
            { ...pillar, id: 'magenta-3', anchor: 'First', translation: [offset, 2, 9] },
            beacon,
            { ...pillar, id: 'acid-4', anchor: 'Second', translation: [-12, 0, 12] },
            { ...pillar, id: 'acid-1', anchor: 'Third', translation: [-15, 0, -12] }
        ]
    } as const;
    try {
        createArenaWorld({ scene, models, layout, lanes, nowMs: () => 0 });
        const sky = scene.getLightByName('arena-hemi');
        expect(sky?.diffuse.toHexString()).toBe(lanes?.environment.sky ?? '#FFFFFF');
        expect(sky instanceof HemisphericLight && sky.groundColor.toHexString()).toBe(lanes?.environment.ground ?? '#000000');
        expect(scene.getLightByName('concourse-amber')?.diffuse.toHexString()).toBe(lanes?.environment.key ?? '#FFFFFF');
        expect(scene.getMeshByName('floor')?.getBoundingInfo().boundingBox.maximum.x).toBe(width / 2);
        expect(models.diagnostics().placements).toHaveLength(expected ? 4 : 0);
        if (!expected || !shadow) {
            expect(models.diagnostics().failures).toEqual([expect.stringContaining('arena-lanes')]);
            return;
        }
        const rings = ['First', 'Second', 'Third'].map((name) => scene.getTransformNodeByName(name)!.getChildMeshes()[0]);
        expect(rings.map((ring) => ring.isPickable)).toEqual([false, false, false]);
        expect(rings.map((ring) => ring.material instanceof StandardMaterial && ring.material.diffuseColor.toHexString())).toEqual([
            '#FF3DF2',
            '#49FF86',
            '#49FF86'
        ]);
        expect(rings[2].isAnInstance).toBe(true);
        expect(rings[0].computeWorldMatrix(true).getTranslation().asArray()).toEqual(expected.map((n) => expect.closeTo(n, 5)));
        const bounds = rings[0].getBoundingInfo().boundingBox.extendSizeWorld;
        expect(bounds.x).toBeCloseTo(1.54, 1);
        expect(bounds.y).toBeCloseTo(1.54, 1);
        expect(bounds.z).toBeLessThan(0.045);
        const contact = scene.getTransformNodeByName('Light')!.getChildMeshes()[0];
        expect(contact.computeWorldMatrix(true).getTranslation().asArray()).toEqual(shadow.map((n) => expect.closeTo(n, 5)));
        scene.onBeforeRenderObservable.notifyObservers(scene);
        expect(contact.isVisible).toBe(false);
    }
    finally {
        engine.dispose();
    }
});

it('loses only the frame that failed, reports it and draws the next', () => {
    const reported = new Array<Error>();
    vi.stubGlobal('reportError', (error: Error) => reported.push(error));
    const fixture = new PreviewFixture();
    try {
        fixture.props.current = { ...fixture.props.current, roomId: 'room', roomReady: true };
        fixture.runtime.refreshPresentation();
        fixture.frames(3);
        const drawn = fixture.runtime.scene.getFrameId();
        const failure = new Error('graphics failure');
        vi.spyOn(fixture.runtime.scene, 'render').mockImplementationOnce(() => {
            throw failure;
        });
        fixture.frames(4);
        expect(fixture.runtime.scene.getFrameId()).toBe(drawn + 3);
        expect(reported).toEqual([failure]);
    }
    finally {
        fixture.dispose();
        vi.unstubAllGlobals();
    }
});

it('adapts Auto only during live arena draws and starts fresh after an idle preview', () => {
    vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(8);
    const fixture = new PreviewFixture(2048);
    const { modelView } = fixture.runtime;
    try {
        fixture.frames(2);
        for (let i = 0; i < 43; i++) {
            fixture.now += 50;
            window.dispatchEvent(new Event('resize'));
        }
        expect(modelView.models.quality).toBe('high');
        fixture.runtime.beginInteraction();
        fixture.frames(20, 50);
        expect(modelView.models.quality).toBe('high');
        fixture.frames(20, 50);
        expect(modelView.models.quality).toBe('medium');
        fixture.frames(120, 33.4);
        expect(modelView.models.quality).toBe('high');
        modelView.chooseQuality('medium');
        fixture.frames(50, 50);
        expect(modelView.models.quality).toBe('medium');
    }
    finally {
        fixture.dispose();
    }
});
