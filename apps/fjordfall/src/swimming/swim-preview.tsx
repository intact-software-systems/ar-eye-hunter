import { useEffect, useRef } from 'react';
import { idleInput, SoloPlay } from '../play/solo-play.ts';
import { FjordScene } from '../scene/fjord-scene.ts';
import { GraphicsQuality, type Quality } from '../scene/graphics-quality.ts';
import type { FjordWorld } from '../world/fjord-world.ts';

interface PreviewProps {
    readonly world: FjordWorld;
    readonly paused: boolean;
    readonly placement: boolean;
    readonly quality: Quality;
}

export function SwimPreview({ world, paused, placement, quality }: PreviewProps) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const latest = useRef({ world, placement });
    useEffect(() => {
        latest.current = { world, placement };
    }, [world, placement]);
    const frozen = useRef(paused);
    useEffect(() => {
        frozen.current = paused;
    }, [paused]);
    useEffect(() => {
        const node = canvas.current!;
        const graphics = new GraphicsQuality();
        graphics.choose(quality);
        const scene = new FjordScene(node, graphics);
        let current = latest.current;
        function preview() {
            const { world, placement } = current;
            const ghost = placement ? [world.objects.at(-1)!.id] : [];
            scene.show(world.objects, '', false, ghost);
            return new SoloPlay(world);
        }
        scene.environment(current.world.terrain);
        let session = preview();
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
            }
            const dt = Math.max(0, Math.min(.1, (now - last) / 1000));
            last = now;
            const frame = session.advance(frozen.current ? 0 : dt, idleInput);
            const released = current.world.objects.at(-1)!;
            const fish = frame.poses.find((pose) => pose.id === released.id) ?? released;
            const camera = { ...frame.camera, x: fish.x, y: 2.4, z: fish.z + 5, pitch: -.56, yaw: 0 };
            scene.play({ ...frame, camera }, dt);
            request = requestAnimationFrame(render);
        }
        return () => {
            cancelAnimationFrame(request);
            resize.disconnect();
            scene.dispose();
        };
    }, [quality]);
    return <canvas aria-label={placement ? 'Translucent placement preview' : 'Swimming preview'} ref={canvas} />;
}
