import * as THREE from 'three';

import { fantasyDestination } from '../../games/fantasy/destination.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import type { TerrainTool } from '../../terrain/terrain-editor.tsx';
import { groundLevel } from '../../terrain/voxel-world.ts';
import { SPAWN } from '../../world/cove.ts';
import type { FjordWorld, GroundPoint } from '../../world/fjord-world.ts';
import { LostLighthouse } from '../landscape/lost-lighthouse.ts';
import { TerrainMesh } from '../landscape/terrain-mesh.ts';

import type { SceneStage } from './scene-stage.ts';
interface Environment {
    readonly terrain?: Terrain;
    readonly tool?: TerrainTool;
    readonly game?: FjordWorld['game'];
}

export function environment(stage: SceneStage, { terrain, tool, game }: Environment) {
    stage.destination = fantasyDestination(game);

    const beacon = terrain && game?.quest &&
        game.objectives.some((goal) => goal.kind === 'Deliver' && goal.object === 'lighthouse');
    if (beacon && !stage.lighthouse) {
        stage.lighthouse = new LostLighthouse(stage.models, stage.refresh);
        stage.scene.add(stage.lighthouse.root);
    }
    else if (!beacon && stage.lighthouse) {
        stage.lighthouse.dispose();
        stage.lighthouse = undefined;
    }
    if (stage.workshop) {
        stage.workshop.visible = false;
    }
    stage.terrain = terrain;
    stage.wildlife.reset();
    stage.meadow.open(terrain, game?.spawn ?? SPAWN);
    void stage.skyline.open(game?.quest ? undefined : terrain);
    stage.village?.dispose();
    stage.village = undefined;
    stage.wind?.dispose();
    stage.wind = undefined;
    stage.shoreLife?.dispose();
    stage.shoreLife = undefined;
    stage.lastPlay = undefined;
    stage.level = -1;
    for (const child of stage.scene.children) {
        if (child instanceof THREE.Mesh) {
            child.visible = !terrain;
        }
    }
    stage.contacts.visible = false;
    stage.surveySeconds = 0;
    stage.scene.background = stage.daylight.sky;
    stage.scene.fog = stage.daylight.fog;
    stage.brush.visible = !!terrain && !!tool;
    if (terrain) {
        if (!stage.chunks) {
            stage.chunks = new TerrainMesh();
            stage.scene.add(stage.chunks);
        }
        if (tool) {
            const { x, y, z } = tool.center;
            const radius = tool.radius;
            const height = tool.mode === 'Dig' || tool.mode === 'Place' ? y : groundLevel(terrain, tool.center);
            stage.brush.box.min.set(x - radius, height, z - radius);
            stage.brush.box.max.set(x + radius + 1, height + 1, z + radius + 1);
        }
        stream(stage, stage.build.center);
    }
    else {
        stage.chunks?.dispose();
        stage.chunks = undefined;
    }
}
export function stream(stage: SceneStage, point: GroundPoint) {
    if (!stage.terrain || !stage.chunks) {
        return;
    }
    // Build raycasts use the resident terrain, so changing quality must not shrink its pick surface.
    const radius = stage.playing && stage.renderer.getPixelRatio() < 0.9 ? 2 : 3;
    stage.chunks.update(stage.terrain, point, radius);
    scheduleChunk(stage);
}
function scheduleChunk(stage: SceneStage) {
    if (!stage.pendingChunk) {
        stage.pendingChunk = requestAnimationFrame(() => {
            stage.pendingChunk = 0;
            if (stage.chunks?.buildNext()) {
                stage.level = -1;
                // The designer covers incomplete terrain with an illustration until the last chunk.
                if (!stage.onTerrainReady) {
                    stage.draw();
                }
                scheduleChunk(stage);
            }
            else if (stage.terrain && stage.onTerrainReady) {
                stage.draw();
                stage.onTerrainReady(stage.terrain);
            }
        });
    }
}
// Hold a complete foreground when an ability demo is paused, including after a resize.
export function freezePreview(stage: SceneStage) {
    if (!stage.pendingChunk) {
        return;
    }
    cancelAnimationFrame(stage.pendingChunk);
    stage.pendingChunk = 0;
    for (let i = 0; i < 9; i++) {
        stage.chunks?.buildNext();
    }
    stage.level = -1;
    stage.draw();
}
