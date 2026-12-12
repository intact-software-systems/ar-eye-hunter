import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Scene } from '@babylonjs/core/scene.js';
import { readFile } from 'node:fs/promises';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { createInitialArenaState, spawnWeaponPickup } from '@ar-eye-hunter/simulation.ts';
import { createRallarMotionBuffer } from '@shared/rallar-motion/mod.ts';
import { AdaptiveModels } from '../../game-assets/adaptive-models.ts';

import type { PlayerPose, RemotePlayer } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { syncRemoteAvatars } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-peer-view.ts';
import type {
    PickupAvatar,
    RemoteAvatar,
    TargetAvatar
} from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-contracts.ts';
import { syncPickupAvatars, syncTargetAvatars } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-target-view.ts';

/** Only raster drawing is replaced; Babylon owns real mesh/material/texture lifetimes. */
class LabelCanvas {
    width = 1;
    height = 1;
    getContext() {
        return { clearRect: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(), fillText: vi.fn() };
    }
    remove(): void {}
}

afterEach(() => vi.unstubAllGlobals());

it.each(['targets', 'pickups', 'peers'] as const)('releases %s resources across repeated spawn and removal', (kind) => {
    vi.stubGlobal('OffscreenCanvas', LabelCanvas);
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const runtime = {
        scene,
        modelView: { models: new AdaptiveModels(scene, { files: {}, baseUrl: '/', quality: 'auto', fetch, requestRedraw: () => {} }) },
        arenaState: spawnWeaponPickup(createInitialArenaState(44, 1000), 1000),
        targets: new Map<string, TargetAvatar>(),
        pickups: new Map<string, PickupAvatar>(),
        sentPickupIds: new Set<string>(),
        avatars: new Map<string, RemoteAvatar>(),
        motionBuffer: createRallarMotionBuffer<PlayerPose>({ interpolationDelayMs: 75, maxExtrapolationMs: 130 }),
        motionSampleKeys: new Map<string, string>(),
        clock: { nowEpochMs: () => 1000, nowMonotonicMs: () => 1000 }
    };
    const populated = runtime.arenaState;
    const remote: RemotePlayer = {
        pose: { sessionId: 'peer', username: 'Peer', color: '#00ff00', position: [0, 0, 0], rotation: [0, 0, 0], score: 0, seq: 1, sentAtEpochMs: 1000 },
        lastSeenEpochMs: 1000
    };
    const baseline = resources(scene);
    try {
        for (let cycle = 0; cycle < 5; cycle++) {
            runtime.arenaState = populated;
            if (kind === 'targets') {
                syncTargetAvatars(runtime, 1000);
            }
            if (kind === 'pickups') {
                syncPickupAvatars(runtime, 1000);
            }
            if (kind === 'peers') {
                syncRemoteAvatars(runtime, new Map([['peer', remote]]));
            }
            expect(scene.materials.length).toBeGreaterThan(baseline.materials);
            runtime.arenaState = { ...populated, targets: [], pickups: [] };
            if (kind === 'targets') {
                syncTargetAvatars(runtime, 1000);
            }
            if (kind === 'pickups') {
                syncPickupAvatars(runtime, 1000);
            }
            if (kind === 'peers') {
                syncRemoteAvatars(runtime, new Map());
                expect(runtime.modelView.models.diagnostics().placements).toHaveLength(0);
            }
            expect(resources(scene)).toEqual(baseline);
        }
    }
    finally {
        scene.dispose();
        engine.dispose();
    }
});

it('animates the accepted interpolated peer at ground level and releases the rig on departure', async () => {
    vi.stubGlobal('OffscreenCanvas', LabelCanvas);
    const bytes = await readFile('assets/3d/rallar-explorer/rallar-explorer.glb');
    const engine = new NullEngine();
    engine.getCaps().maxTextureSize = 4096;
    const scene = new Scene(engine);
    const camera = new FreeCamera('observer', new Vector3(0, 1, 0), scene);
    let now = 1000;
    const models = new AdaptiveModels(scene, {
        files: { 'rallar-explorer': [{ file: 'explorer.glb', heightMetres: 1.879, textureSize: 256, clipSeconds: {} }] },
        baseUrl: '/',
        quality: 'auto',
        fetch: async () => new Response(Uint8Array.from(bytes)),
        requestRedraw: () => {}
    });
    const runtime = {
        scene,
        modelView: { models },
        avatars: new Map<string, RemoteAvatar>(),
        motionBuffer: createRallarMotionBuffer<PlayerPose>({ interpolationDelayMs: 75, maxExtrapolationMs: 130 }),
        motionSampleKeys: new Map<string, string>(),
        clock: { nowEpochMs: () => now, nowMonotonicMs: () => now }
    };
    const pose: PlayerPose = {
        sessionId: 'peer',
        username: 'Peer',
        color: '#e6df56',
        position: [0, 1.72, 4],
        rotation: [0, 0, 0],
        score: 0,
        seq: 1,
        sentAtEpochMs: 1000
    };
    try {
        syncRemoteAvatars(runtime, new Map([['peer', { pose, lastSeenEpochMs: now }]]));
        models.update(camera, 0);
        await expect.poll(() => models.diagnostics().placements[0]?.clip).toBe('Idle');
        now = 1100;
        const moved: PlayerPose = { ...pose, position: [0.6, 1.72, 4], seq: 2, sentAtEpochMs: now };
        syncRemoteAvatars(runtime, new Map([['peer', { pose: moved, lastSeenEpochMs: now }]]));
        models.update(camera, 0.1);
        const avatar = runtime.avatars.get('peer')!;
        expect(avatar.root.position.x).toBeCloseTo(0.15);
        expect(avatar.root.position.y).toBeCloseTo(0);
        expect(avatar.explorer.model?.clip).toBe('Walk');
        expect(moved.position).toEqual([0.6, 1.72, 4]);
        expect(scene.skeletons).toHaveLength(1);
        syncRemoteAvatars(runtime, new Map());
        expect(scene.skeletons).toHaveLength(0);
    }
    finally {
        engine.dispose();
    }
});

function resources(scene: Scene) {
    return { meshes: scene.meshes.length, nodes: scene.transformNodes.length, materials: scene.materials.length, textures: scene.textures.length };
}
