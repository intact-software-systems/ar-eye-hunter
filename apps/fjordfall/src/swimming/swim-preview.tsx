import { useCallback, useRef } from 'react';
import { PhotoAlbum } from '../controls/album/photo-album.tsx';
import { sampleAnimation, type AnimationClip, type PartPose } from '../parts/animation.ts';
import { focusTool } from '../parts/selection-draft.ts';
import { idleInput, SoloPlay } from '../play/solo-play.ts';
import type { SwimPoint } from '../play/swimming/swim.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import type { Quality } from '../scene/graphics-quality.ts';
import { PreviewCanvas } from '../scene/preview-canvas.tsx';
import type { FjordWorld } from '../world/fjord-world.ts';
import { LoopOverlay, loopView } from './loop-view.tsx';

interface PreviewProps {
    readonly sideView?: boolean;
    readonly wake?: (dt: number) => { pose: PartPose; wakeTime: number; };
    readonly rate?: number;
    readonly clip?: AnimationClip;
    readonly world: FjordWorld;
    readonly editLoop?: (route: readonly SwimPoint[]) => void;
    readonly paused: boolean;
    readonly placement: boolean;
    readonly quality: Quality;
}

interface PreviewScene {
    readonly sideView?: boolean;
    readonly wake?: PreviewProps['wake'];
    readonly world: FjordWorld;
    readonly clip?: AnimationClip;
    readonly placement: boolean;
    readonly editing: boolean;
}

function preview(scene: FjordScene, { world, clip, placement, editing, wake, sideView }: PreviewScene) {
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
            const frame = wake ? wake(dt) : { pose: sampleAnimation(clip, elapsed) };
            scene.partTool = { ...tool, ...frame };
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
        const yaw = sideView && 'yaw' in fish ? fish.yaw - .22 : 0;
        const distance = sideView ? 3.6 : 5;
        const camera = {
            ...frame.camera,
            ...(overview ??
                {
                    x: fish.x + distance * Math.sin(yaw),
                    y: sideView ? 1.7 : 2.4,
                    z: fish.z + distance * Math.cos(yaw),
                    pitch: -.56,
                    yaw
                })
        };
        scene.play({ ...frame, camera }, dt);
    };
}

export function SwimPreview(
    { world, clip, wake, sideView, rate = 1, paused, editLoop, placement, quality }: PreviewProps
) {
    const editing = !!editLoop;
    const postcard = useRef<(() => HTMLCanvasElement | null) | null>(null);
    const start = useCallback(
        (scene: FjordScene) => preview(scene, { world, clip, placement, editing, wake, sideView }),
        [
            sideView,
            wake,
            world,
            clip,
            placement,
            editing
        ]
    );
    return (
        <PreviewCanvas
            world={world}
            quality={quality}
            start={start}
            postcard={wake ? postcard : undefined}
            rate={paused ? 0 : clip ? rate : 1}
            label={clip ? clip.name + ' preview' : placement ? 'Translucent placement preview' : 'Swimming preview'}
        >
            {wake && <PhotoAlbum postcard={postcard} />}
            {editLoop && <LoopOverlay world={world} change={editLoop} />}
        </PreviewCanvas>
    );
}
