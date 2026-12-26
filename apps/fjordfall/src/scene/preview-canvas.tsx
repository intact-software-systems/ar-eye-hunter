import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { FjordWorld } from '../world/fjord-world.ts';
import { FjordScene } from './fjord-scene.ts';
import { GraphicsQuality, type Quality } from './graphics-quality.ts';

interface PreviewProps {
    readonly world: FjordWorld;
    readonly quality: Quality;
    readonly rate: number;
    readonly label: string;
    readonly start: (scene: FjordScene) => (seconds: number) => void;
    readonly postcard?: RefObject<(() => HTMLCanvasElement | null) | null>;
    readonly children?: ReactNode;
}
export function PreviewCanvas({ world, quality, rate, label, start, postcard, children }: PreviewProps) {
    const [generation, restart] = useState(0);
    const [failed, setFailed] = useState(false);
    const canvas = useRef<HTMLCanvasElement>(null);
    const latest = useRef({ world, start });
    useEffect(() => {
        latest.current = { world, start };
    }, [world, start]);
    const playback = useRef(1);
    useEffect(() => {
        playback.current = rate;
    }, [rate]);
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
        let draw = current.start(scene);
        let dirty = true;
        let running = false;
        const resize = new ResizeObserver(() => {
            scene.resize();
            dirty = true;
        });
        resize.observe(node);
        let last = performance.now();
        if (postcard) {
            // The WebGL buffer may be cleared between frames. Redraw the visible pose without advancing it.
            postcard.current = () => {
                if (node.getContext('webgl2')?.isContextLost()) {
                    return null;
                }
                scene.draw();
                return node;
            };
        }
        let request = requestAnimationFrame(render);
        function render(now: number) {
            if (current !== latest.current) {
                if (current.world.terrain !== latest.current.world.terrain) {
                    scene.environment(latest.current.world.terrain);
                }
                current = latest.current;
                draw = current.start(scene);
                dirty = true;
            }
            const dt = Math.max(0, Math.min(.1, (now - last) / 1000));
            last = now;
            if (playback.current || running || dirty) {
                running = playback.current > 0;
                draw(dt * playback.current);
                dirty = false;
            }
            request = requestAnimationFrame(render);
        }
        function stop() {
            if (postcard) {
                postcard.current = null;
            }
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
    }, [quality, generation, postcard]);

    return (
        <>
            <canvas
                key={generation}
                aria-label={label}
                ref={canvas}
            />
            {failed && (
                <div className="preview-failure" role="alert">
                    Preview paused.<button onClick={() => restart(generation + 1)}>Retry preview</button>
                </div>
            )}
            {!failed && children}
        </>
    );
}
