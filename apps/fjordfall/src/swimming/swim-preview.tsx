import { useEffect, useRef, useState } from 'react';
import { sampleAnimation, type AnimationClip } from '../parts/animation.ts';
import { focusTool } from '../parts/selection-draft.ts';
import { idleInput, SoloPlay } from '../play/solo-play.ts';
import type { SwimPoint } from '../play/swim.ts';
import { FjordScene } from '../scene/fjord-scene.ts';
import { GraphicsQuality, type Quality } from '../scene/graphics-quality.ts';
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
        scene.show(world.objects, '', false, [], true);
        scene.edit({ worldId: world.id, mode: 'Create', item: model });
        scene.finishMotion();
        let elapsed = 0;
        return (dt: number) => {
            elapsed += dt;
            scene.partTool = { ...tool, pose: sampleAnimation(clip, elapsed) };
            scene.show(world.objects, '', false, [], true);
            scene.draw();
        };
    }
    scene.partTool = undefined;
    scene.show(world.objects, '', false, placement ? [model.id] : []);
    const session = new SoloPlay(world);
    const overview = editing ? loopView(model) : undefined;
    return (dt: number) => {
        const frame = session.advance(dt, idleInput);
        const fish = frame.poses.find((pose) => pose.id === model.id) ?? model;
        const camera = { ...frame.camera, ...(overview ?? { x: fish.x, y: 2.4, z: fish.z + 5, pitch: -.56, yaw: 0 }) };
        scene.play({ ...frame, camera }, dt);
    };
}

export function SwimPreview({ world, clip, rate = 1, paused, editLoop, placement, quality }: PreviewProps) {
    const [generation, restart] = useState(0);
    const [failed, setFailed] = useState(false);
    const editing = !!editLoop;
    const canvas = useRef<HTMLCanvasElement>(null);
    const latest = useRef({ world, clip, placement, editing });
    useEffect(() => {
        latest.current = { world, clip, placement, editing };
    }, [world, clip, placement, editing]);
    const playback = useRef(1);
    useEffect(() => {
        playback.current = paused ? 0 : clip ? rate : 1;
    }, [paused, clip, rate]);
    useEffect(() => {
        const node = canvas.current!;
        const graphics = new GraphicsQuality();
        graphics.choose(quality);
        if (generation) {
            graphics.recover();
        }
        let scene: FjordScene;
        try {
            scene = new FjordScene(node, graphics);
        }
        catch {
            setFailed(true);
            return;
        }
        setFailed(false);
        let current = latest.current;
        scene.environment(current.world.terrain);
        let draw = preview(scene, current);
        const resize = new ResizeObserver(() => scene.resize());
        resize.observe(node);
        let last = performance.now();
        let request = requestAnimationFrame(render);
        function render(now: number) {
            if (current !== latest.current) {
                if (current.world.terrain !== latest.current.world.terrain) {
                    scene.environment(latest.current.world.terrain);
                }
                current = latest.current;
                draw = preview(scene, current);
            }
            const dt = Math.max(0, Math.min(.1, (now - last) / 1000));
            last = now;
            draw(dt * playback.current);
            request = requestAnimationFrame(render);
        }
        function stop() {
            cancelAnimationFrame(request);
            resize.disconnect();
            scene.dispose();
        }
        function lost(event: Event) {
            event.preventDefault();
            stop();
            setFailed(true);
        }
        const restore = () => restart(generation + 1);
        node.addEventListener('webglcontextlost', lost);
        node.addEventListener('webglcontextrestored', restore);
        return () => {
            node.removeEventListener('webglcontextlost', lost);
            node.removeEventListener('webglcontextrestored', restore);
            stop();
            // A quality change reuses the same canvas. Only retire detached previews.
            if (!node.isConnected) {
                const context = node.getContext('webgl2');
                if (context && !context.isContextLost()) {
                    context.getExtension('WEBGL_lose_context')?.loseContext();
                }
            }
        };
    }, [quality, generation]);

    return (
        <>
            <canvas
                key={generation}
                aria-label={clip
                    ? clip.name + ' preview'
                    : placement
                    ? 'Translucent placement preview'
                    : 'Swimming preview'}
                ref={canvas}
            />
            {failed && (
                <div className="preview-failure" role="alert">
                    Preview paused.<button onClick={() => restart(generation + 1)}>Retry preview</button>
                </div>
            )}
            {!failed && editLoop && <LoopOverlay world={world} change={editLoop} />}
        </>
    );
}
