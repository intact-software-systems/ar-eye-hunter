import { useCallback } from 'react';
import { sampleAnimation, type AnimationClip } from '../parts/animation.ts';
import { focusTool } from '../parts/selection-draft.ts';
import { idleInput, SoloPlay } from '../play/solo-play.ts';
import type { SwimPoint } from '../play/swimming/swim.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import type { Quality } from '../scene/graphics-quality.ts';
import { PreviewCanvas } from '../scene/preview-canvas.tsx';
import type { FjordWorld } from '../world/fjord-world.ts';
import { LoopOverlay, loopView } from './loop-view.tsx';

interface PreviewProps {
    readonly rate?: number;
    readonly clip?: AnimationClip;
    readonly world: FjordWorld;
    readonly editLoop?: (route: readonly SwimPoint[]) => void;
    readonly paused: boolean;
    readonly placement: boolean;
    readonly quality: Quality;
}

interface PreviewScene {
    readonly world: FjordWorld;
    readonly clip?: AnimationClip;
    readonly placement: boolean;
    readonly editing: boolean;
}

function preview(scene: FjordScene, { world, clip, placement, editing }: PreviewScene) {
    const model = world.objects.at(-1)!;
    if (clip) {
        const tool = focusTool(model.id, model.parts?.find((part) => part.whole));
        scene.partTool = tool;
        scene.show(world.objects, '', { invalid: false, ghosts: [], isolated: true });
        scene.edit({ worldId: world.id, mode: 'Create', purpose: 'motion', item: model });
        scene.finishMotion();
        let elapsed = 0;
        return (dt: number) => {
            elapsed += dt;
            scene.partTool = { ...tool, pose: sampleAnimation(clip, elapsed) };
            scene.show(world.objects, '', { invalid: false, ghosts: [], isolated: true });
            scene.draw();
        };
    }
    scene.partTool = undefined;
    scene.show(world.objects, '', placement ? { ghosts: [model.id], invalid: false, isolated: false } : false);
    const session = new SoloPlay(world);
    if (!editing && model.swimDesign?.fin) {
        const view = { id: model.id, mode: 'Follow' } as const;
        return (dt: number) => scene.play(session.advance(dt, { ...idleInput, aspect: scene.aspect }, view), dt);
    }
    const overview = editing ? loopView(model) : undefined;
    return (dt: number) => {
        const frame = session.advance(dt, idleInput);
        const fish = frame.poses.find((pose) => pose.id === model.id) ?? model;
        const camera = { ...frame.camera, ...(overview ?? { x: fish.x, y: 2.4, z: fish.z + 5, pitch: -.56, yaw: 0 }) };
        scene.play({ ...frame, camera }, dt);
    };
}

export function SwimPreview({ world, clip, rate = 1, paused, editLoop, placement, quality }: PreviewProps) {
    const editing = !!editLoop;
    const start = useCallback((scene: FjordScene) => preview(scene, { world, clip, placement, editing }), [
        world,
        clip,
        placement,
        editing
    ]);
    return (
        <PreviewCanvas
            world={world}
            quality={quality}
            start={start}
            rate={paused ? 0 : clip ? rate : 1}
            label={clip ? clip.name + ' preview' : placement ? 'Translucent placement preview' : 'Swimming preview'}
        >
            {editLoop && <LoopOverlay world={world} change={editLoop} />}
        </PreviewCanvas>
    );
}
