import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Scene } from '@babylonjs/core/scene.js';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';

import { computePillarPlacements } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-world-view.ts';
import { loadSignalPillars } from '../../../apps/ar-eye-hunter-v1/src/game/scene/load-signal-pillars.ts';

const url = '/arena/signal-pillar.glb';
const file = new URL('../../../assets/3d/signal-pillar/signal-pillar.glb', import.meta.url);

it('shares the imported geometry and material at twelve ground pivots across successive scenes', async () => {
    const engine = new NullEngine();
    const bytes = await readFile(file);
    try {
        for (let cycle = 0; cycle < 3; cycle++) {
            const scene = new Scene(engine);
            let ready = false;
            await loadSignalPillars({
                scene,
                url,
                placements: computePillarPlacements(100),
                fetch: async () => new Response(bytes),
                onAttached: () => {
                    ready = true;
                },
                onRendered: () => {}
            });
            expect(ready).toBe(true);
            const bodies = scene.meshes.filter((mesh) => mesh.getTotalVertices());
            expect(bodies).toHaveLength(12);
            expect(bodies[0].geometry).toBeTruthy();
            expect(new Set(bodies.map((body) => body.geometry)).size).toBe(1);
            expect(new Set(bodies.map((body) => body.material)).size).toBe(1);
            expect(bodies[0].material).toBeTruthy();
            const positions = new Set<string>();
            for (const body of bodies) {
                const world = body.computeWorldMatrix(true);
                const box = body.getBoundingInfo().boundingBox;
                expect(body.isEnabled() && body.isVisible).toBe(true);
                expect(box.minimumWorld.y).toBeCloseTo(0);
                expect(box.maximumWorld.y).toBeCloseTo(4.8);
                expect(body.isPickable).toBe(false);
                expect(body.checkCollisions).toBe(false);
                const column = [-32, -12, 16, 34].indexOf(Math.round(box.centerWorld.x));
                expect(column).toBeGreaterThanOrEqual(0);
                positions.add(`${Math.round(box.centerWorld.x)},${Math.round(box.centerWorld.z)}`);
                const hatch = Vector3.TransformNormal(Vector3.Forward(), world);
                expect(hatch.x).toBeCloseTo(Math.sin(column * 0.4));
                expect(hatch.z).toBeCloseTo(Math.cos(column * 0.4));
            }
            expect(positions).toEqual(
                new Set([
                    '-32,-34',
                    '-32,-8',
                    '-32,22',
                    '-12,-34',
                    '-12,-8',
                    '-12,22',
                    '16,-34',
                    '16,-8',
                    '16,22',
                    '34,-34',
                    '34,-8',
                    '34,22'
                ])
            );
            scene.dispose();
            expect(bodies.every((body) => body.isDisposed())).toBe(true);
            expect(engine.scenes).toHaveLength(0);
        }
    }
    finally {
        engine.dispose();
    }
});

it('aborts the outgoing request and ignores a late response on a replacement scene', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const response = Promise.withResolvers<Response>();
    let aborted = false;
    const events: string[] = [];
    try {
        const loading = loadSignalPillars({
            scene,
            url,
            placements: computePillarPlacements(100),
            fetch: async (_url, request) => {
                request?.signal?.addEventListener('abort', () => {
                    aborted = true;
                });
                return response.promise;
            },
            onAttached: () => events.push('attached'),
            onRendered: () => events.push('rendered')
        });
        scene.dispose();
        const replacement = new Scene(engine);
        expect(aborted).toBe(true);
        response.resolve(new Response(await readFile(file)));
        await loading;
        expect(events).toEqual([]);
        expect(scene.meshes).toHaveLength(0);
        expect(replacement.meshes).toHaveLength(0);
    }
    finally {
        engine.dispose();
    }
});
