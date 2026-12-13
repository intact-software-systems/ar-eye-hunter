import { useEffect, useRef, useState } from 'react';
import { idleInput, SoloPlay } from '../play/solo-play.ts';
import type { SwimPoint } from '../play/swim.ts';
import { FjordScene } from '../scene/fjord-scene.ts';
import { GraphicsQuality, type Quality } from '../scene/graphics-quality.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import { LoopOverlay, loopView } from './loop-view.tsx';

interface PreviewProps {
    readonly world: FjordWorld;
    readonly editLoop?: (route: readonly SwimPoint[]) => void;
    readonly paused: boolean;
    readonly placement: boolean;
    readonly quality: Quality;
}

export function SwimPreview({ world, paused, editLoop, placement, quality }: PreviewProps) {
    const [generation, restart] = useState(0);
    const [failed, setFailed] = useState(false);
    const editing = !!editLoop;
    const canvas = useRef<HTMLCanvasElement>(null);
    const latest = useRef({ world, placement, editing });
    useEffect(() => {
        latest.current = { world, placement, editing };
    }, [world, placement, editing]);
    const frozen = useRef(paused);
    useEffect(() => {
        frozen.current = paused;
    }, [paused]);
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
        function preview() {
            const { world, placement } = current;
            const ghost = placement ? [world.objects.at(-1)!.id] : [];
            scene.show(world.objects, '', false, ghost);
            return new SoloPlay(world);
        }
        scene.environment(current.world.terrain);
        let session = preview();
        let overview = current.editing ? loopView(current.world.objects.at(-1)!) : undefined;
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
                session = preview();
                overview = current.editing ? loopView(current.world.objects.at(-1)!) : undefined;
            }
            const dt = Math.max(0, Math.min(.1, (now - last) / 1000));
            last = now;
            const frame = session.advance(frozen.current ? 0 : dt, idleInput);
            const released = current.world.objects.at(-1)!;
            const fish = frame.poses.find((pose) => pose.id === released.id) ?? released;
            const camera = {
                ...frame.camera,
                ...(overview ?? { x: fish.x, y: 2.4, z: fish.z + 5, pitch: -.56, yaw: 0 })
            };
            scene.play({ ...frame, camera }, dt);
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
                aria-label={placement ? 'Translucent placement preview' : 'Swimming preview'}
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
