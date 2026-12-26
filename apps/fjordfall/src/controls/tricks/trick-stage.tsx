import {
    useEffect,
    useRef,
    useState,
    type RefObject
} from 'react';
import type { Matrix4 } from 'three';

import type { PartTool } from '../../parts/part-selection.ts';
import { startLifePerformance, type LifePerformance } from '../../scene/life-performance.ts';
import type { CompanionHouse, TrickMove } from '../../world/companion-choice.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import {
    createTrickStage,
    type PreviewDrawing,
    type TrickPose,
    type TrickStageView
} from '../stage-renderer.ts';

interface TrickStageProps {
    readonly level?: number;
    readonly drawing: WorldObject;
    readonly postcard?: RefObject<(() => HTMLCanvasElement | null) | null>;
    readonly move: TrickMove | undefined;
    readonly progress: RefObject<number>;
    readonly reduced: boolean;
}

export function useStage(drawing: PreviewDrawing, level = 3, tool?: PartTool) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const stage = useRef<TrickStageView | undefined>(undefined);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        const node = canvas.current;
        if (!node) {
            return;
        }
        try {
            stage.current = createTrickStage(node, drawing, { level, tool });
        }
        catch {
            setFailed(true);
            return;
        }
        return () => {
            stage.current?.dispose();
            stage.current = undefined;
        };
    }, [drawing, level, tool]);
    return { canvas, stage, failed };
}

interface LifeStageProps extends LifePerformance {
    readonly drawing: WorldObject;
    readonly replay: number;
}

export function LifeStage({ drawing, level, replay, reduced, reaction, onFinish }: LifeStageProps) {
    const { canvas, stage, failed } = useStage(drawing, level);
    useEffect(() => {
        const preview = stage.current;
        if (!preview) {
            onFinish();
            return;
        }
        return startLifePerformance(preview.life, { level, reduced, reaction, onFinish });
    }, [drawing, level, replay, reduced, reaction, onFinish, stage]);
    return failed ? <p>Preview unavailable</p> : <canvas ref={canvas} aria-label="Living drawing" />;
}

export function HomePreview({ drawing, design }: { readonly drawing: WorldObject; readonly design: CompanionHouse; }) {
    const { canvas, stage, failed } = useStage(drawing);
    useEffect(() => {
        stage.current?.showHome(design);
    }, [drawing, design, stage]);
    return failed ? <p>Preview unavailable</p> : <canvas ref={canvas} aria-label="Home preview" />;
}

export function TrickStage({ level, postcard, drawing, move, progress, reduced }: TrickStageProps) {
    const { canvas, stage, failed } = useStage(drawing, level);

    useEffect(() => {
        const preview = stage.current;
        if (!preview) {
            return;
        }
        let frame = 0;
        function tick() {
            preview?.draw(computeTrickPose(move, progress.current, reduced));
            if (move && !reduced) {
                frame = requestAnimationFrame(tick);
            }
        }
        tick();
        if (postcard) {
            postcard.current = () => {
                preview.draw(computeTrickPose(move, progress.current, reduced));
                return canvas.current;
            };
        }
        return () => {
            cancelAnimationFrame(frame);
            if (postcard) {
                postcard.current = null;
            }
        };
    }, [drawing, level, move, progress, reduced, canvas, postcard]);

    return failed
        ? <p>Preview unavailable</p>
        : <canvas ref={canvas} aria-label="Trick stage" style={{ position: 'static', touchAction: 'pan-y' }} />;
}

export function computeTrickPose(move: TrickMove | undefined, progress: number, reduced: boolean): TrickPose {
    if (reduced || !move) {
        return { lift: 0, yaw: 0, roll: 0 };
    }
    return {
        lift: move === 'Hop' ? 2.6 * progress * (1 - progress) : 0,
        yaw: move === 'Spin' ? Math.PI * 2 * progress : 0,
        roll: move === 'Wiggle' ? .37 * Math.sin(4 * Math.PI * progress) : 0
    };
}

interface ModelPreviewProps {
    readonly joint?: { readonly id: string; readonly frame: RefObject<Matrix4 | undefined>; };
    readonly tool?: PartTool;
    readonly light?: 'Day' | 'Dusk' | 'Night';
    readonly label: string;
    readonly pitch?: number;
    readonly yaw?: number;
    readonly drawing: PreviewDrawing;
    readonly level: number;
    readonly paused: boolean;
}

export function ModelPreview({ drawing, level, paused, label, yaw = 0, pitch, light, tool, joint }: ModelPreviewProps) {
    const { canvas, stage, failed } = useStage(drawing, level, tool);
    const marker = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const preview = stage.current;
        if (!preview) {
            return;
        }
        const render = () => {
            preview.atlas.animate(performance.now() / 1000, paused);
            preview.draw({ lift: .32, yaw, pitch, roll: 0 }, light);
        };
        render();
        if (!paused && preview.animated) {
            const timer = window.setInterval(render, 125);
            return () => window.clearInterval(timer);
        }
    }, [stage, drawing, paused, level, yaw, pitch, light, tool]);
    useEffect(() => {
        const view = stage.current?.life;
        const pin = marker.current;
        const node = canvas.current;
        if (!view || !pin || !node || !joint) {
            return;
        }
        const piece = view.model.pieces.find(({ part }) => part?.id === joint.id);
        if (!piece) {
            return;
        }
        // The piece mesh's local origin is its joint, including in the test pose.
        const point = piece.pivot.clone();
        const project = () => {
            piece.surface.mesh.getWorldPosition(point).project(view.camera);
            joint.frame.current = piece.surface.mesh.parent?.matrixWorld;
            pin.style.left = (1 + point.x) * 50 + '%';
            pin.style.top = (1 - point.y) * 50 + '%';
        };
        project();
        const observer = new ResizeObserver(project);
        observer.observe(node);
        return () => {
            joint.frame.current = undefined;
            observer.disconnect();
        };
    }, [stage, canvas, drawing, level, yaw, pitch, tool, joint]);
    return failed ? <p>Preview unavailable</p> : (
        <>
            <canvas ref={canvas} aria-label={label} />
            {joint && <span ref={marker} role="img" aria-label="Suggested joint" className="joint-marker" />}
        </>
    );
}
