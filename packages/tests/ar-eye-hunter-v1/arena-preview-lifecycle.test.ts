// @vitest-environment happy-dom
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createInitialArenaState, toArenaSnapshot } from '@ar-eye-hunter/simulation.ts';
import { createTournamentArena, type TournamentArena } from '@ar-eye-hunter/tournament-arena.ts';

import { createDefaultArenaAudioSettings } from '../../../apps/ar-eye-hunter-v1/src/game/arena-audio.ts';
import { createDefaultMobileControlSettings } from '../../../apps/ar-eye-hunter-v1/src/game/mobile-input.ts';
import type { BabylonArenaProps } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-contracts.ts';
import { createEyeBeamWindup } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-effects.ts';
import { ArenaSceneRuntime } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-runtime.ts';
import { applyLook } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-step.ts';
import { ArenaTouchInput } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-touch-input.ts';
import type { ArenaTournamentClient } from '../../../apps/ar-eye-hunter-v1/src/game/tournament/arena-tournament-client.ts';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(() => vi.restoreAllMocks());

class PreviewFixture {
    now = 1_000;
    readonly engine = new NullEngine();
    readonly canvas = document.createElement('canvas');
    readonly props = { current: previewProps() };
    readonly runtime: ArenaSceneRuntime;

    constructor() {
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
        this.runtime = new ArenaSceneRuntime({
            canvas: this.canvas,
            engine: this.engine,
            props: this.props,
            mobileSettings: createDefaultMobileControlSettings(),
            audioSettings: createDefaultArenaAudioSettings(),
            clock: { nowEpochMs: () => this.now, nowMonotonicMs: () => this.now }
        });
        // NullEngine has no shader compiler; browser coverage checks actual material readiness.
        vi.spyOn(this.runtime.scene, 'isReady').mockReturnValue(true);
        this.runtime.start();
    }

    frames(count: number): void {
        for (let index = 0; index < count; index++) {
            this.now += 20;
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
            expect(fixture.runtime.simulation.canPublish(fixture.now)).toBe(false);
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
    return {
        localSessionId: undefined,
        localUsername: 'local',
        localColor: '#00ff88',
        roomId: undefined,
        roomReady: false,
        networkEnabled: false,
        spectating: false,
        authority: { roomId: undefined, sessionId: undefined, epoch: undefined, local: false, fresh: false, freshUntilEpochMs: 0 },
        linkState: { tone: 'live', label: 'Preview', detail: '', playerCount: 1, actionNeeded: false },
        presenceNotices: [],
        remotePlayers: new Map(),
        remoteShots: [],
        remotePlayerHits: [],
        remoteEvents: [],
        arenaSnapshot: toArenaSnapshot(createInitialArenaState(44, 1_000), undefined, 1_000),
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

it('shows a scenic pair only in preview and retires their placements before play', () => {
    const fixture = new PreviewFixture();
    try {
        fixture.frames(10);
        const { runtime } = fixture;
        const explorers = () => runtime.modelView.models.diagnostics().placements.filter((entry) => entry.id === 'rallar-explorer');
        expect(explorers()).toHaveLength(2);
        expect(runtime.avatars.size).toBe(0);
        expect(runtime.modelView.models.diagnostics().placements.filter((entry) => entry.id === 'signal-pillar')).toHaveLength(12);
        runtime.beginInteraction();
        fixture.frames(1);
        expect(explorers()).toHaveLength(0);
    }
    finally {
        fixture.dispose();
    }
});

it('shows alternating floating lane rings at every pillar without model downloads', () => {
    const fixture = new PreviewFixture();
    try {
        fixture.frames(10);
        const { scene, arenaState } = fixture.runtime;
        const size = arenaState.layout.halfSize * 2;
        const rings = scene.meshes.filter((mesh) => mesh.isEnabled() && mesh.isVisible && mesh.position.y === 4.25);
        expect(rings).toHaveLength(12);
        for (const [column, x] of [-0.32, -0.12, 0.16, 0.34].entries()) {
            for (const z of [-0.34, -0.08, 0.22]) {
                const ring = rings.find(({ position }) => position.x === x * size && position.z === z * size);
                expect(ring?.material).toMatchObject({
                    diffuseColor: Color3.FromHexString(column % 2 === 0 ? '#49ff86' : '#ff3df2')
                });
                const bounds = ring?.getBoundingInfo().boundingBox.extendSizeWorld;
                expect(bounds?.x).toBeCloseTo(1.03, 1);
                expect(bounds?.y).toBeCloseTo(1.03, 1);
                expect(bounds?.z).toBeLessThan(0.03);
            }
        }
    }
    finally {
        fixture.dispose();
    }
});
