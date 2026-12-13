import { useEffect, useRef } from 'react';
import { idleInput, SoloPlay } from '../play/solo-play.ts';
import { FjordScene } from '../scene/fjord-scene.ts';
import { GraphicsQuality } from '../scene/graphics-quality.ts';
import type { FjordWorld } from '../world/fjord-world.ts';

export function SwimPreview({ world, paused }: { world: FjordWorld; paused: boolean; }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const latest = useRef(world);
    useEffect(() => {
        latest.current = world;
    }, [world]);
    const frozen = useRef(paused);
    useEffect(() => {
        frozen.current = paused;
    }, [paused]);
    useEffect(() => {
        const node = canvas.current!;
        const scene = new FjordScene(node, new GraphicsQuality());
        let current = latest.current;
        let session = new SoloPlay(current);
        scene.environment(current.terrain);
        scene.show(current.objects, '', false);
        const resize = new ResizeObserver(() => scene.resize());
        resize.observe(node);
        let last = performance.now();
        let request = requestAnimationFrame(render);
        function render(now: number) {
            if (current !== latest.current) {
                if (current.terrain !== latest.current.terrain) {
                    scene.environment(latest.current.terrain);
                }
                current = latest.current;
                session = new SoloPlay(current);
                scene.show(current.objects, '', false);
            }
            const dt = Math.max(0, Math.min(.1, (now - last) / 1000));
            last = now;
            const frame = session.advance(frozen.current ? 0 : dt, idleInput);
            const released = current.objects.at(-1)!;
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
    }, []);
    return <canvas aria-label="Swimming preview" ref={canvas} />;
}
