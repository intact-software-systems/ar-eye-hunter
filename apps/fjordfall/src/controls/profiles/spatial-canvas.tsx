import { useLayoutEffect, useRef, type PointerEvent } from 'react';

import { SpatialInput, type DrawingSession } from './spatial-input.ts';
import { SpatialStage } from './spatial-stage.ts';

function point(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const { clientX, clientY } = event;
    return { x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height, clientX, clientY };
}

interface CanvasProps {
    readonly level: number;
    readonly session: DrawingSession;
    readonly unavailable: (lost: boolean) => void;
}

function useStage({ level, session, unavailable }: CanvasProps) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const stage = useRef<SpatialStage | undefined>(undefined);
    const input = useRef<SpatialInput | undefined>(undefined);
    const current = useRef(session);
    useLayoutEffect(() => {
        if (session.item !== current.current.item) {
            stage.current?.replace(session.item, session.offset - current.current.offset);
        }
        current.current = session;
    });
    useLayoutEffect(() => {
        const node = canvas.current!;
        let model: SpatialStage;
        try {
            model = new SpatialStage(node, current.current.item, level);
        }
        catch {
            unavailable(true);
            return;
        }
        stage.current = model;
        input.current = new SpatialInput(model);
        const events = new AbortController();
        const interrupt = () => input.current?.interrupt(current.current);
        const resize = new ResizeObserver(() => {
            interrupt();
            model.resize();
        });
        resize.observe(node);
        listen(node, model, { events, interrupt, unavailable });
        return () => {
            events.abort();
            resize.disconnect();
            input.current = undefined;
            stage.current = undefined;
            model.dispose();
        };
    }, [level, unavailable]);
    return { input, stage, canvas };
}

interface Lifecycle {
    readonly events: AbortController;
    readonly interrupt: () => void;
    readonly unavailable: CanvasProps['unavailable'];
}

function listen(canvas: HTMLCanvasElement, stage: SpatialStage, { events, interrupt, unavailable }: Lifecycle) {
    const { signal } = events;
    window.addEventListener('blur', interrupt, { signal });
    canvas.addEventListener('webglcontextlost', (event) => {
        event.preventDefault();
        interrupt();
        unavailable(true);
    }, { signal });
    canvas.addEventListener('webglcontextrestored', () => {
        stage.resize();
        unavailable(false);
    }, { signal });
    canvas.addEventListener('wheel', (event) => {
        event.preventDefault();
        interrupt();
        stage.view.turn(0, 0, Math.exp(-event.deltaY * .001));
        stage.render();
    }, { signal, passive: false });
}

export function SpatialCanvas(props: CanvasProps) {
    const { session } = props;
    const { canvas, input, stage } = useStage(props);
    return (
        <div className="spatial-paper">
            <canvas
                ref={canvas}
                aria-label="3D drawing canvas"
                aria-description="Arrows to draw or turn, Enter to finish a stroke. Plus and minus to zoom."
                tabIndex={0}
                onPointerDown={(event) => {
                    if (event.button === 0) {
                        event.currentTarget.setPointerCapture(event.pointerId);
                        input.current?.down(event.pointerId, point(event), session);
                    }
                }}
                onPointerMove={(event) => input.current?.move(event.pointerId, point(event), session)}
                onPointerUp={(event) => input.current?.up(event.pointerId, point(event), session)}
                onPointerCancel={(event) => input.current?.cancel(event.pointerId, session)}
                onLostPointerCapture={(event) => input.current?.cancel(event.pointerId, session)}
                onBlur={() => input.current?.interrupt(session)}
                onKeyDown={(event) => {
                    if (
                        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', ' ', '+', '-'].includes(event.key)
                    ) {
                        event.preventDefault();
                        event.stopPropagation();
                        input.current?.keyboard(event.key, session);
                    }
                }}
            />
            <button
                onClick={() => {
                    input.current?.interrupt(session);
                    stage.current?.fit();
                }}
            >
                Fit
            </button>
        </div>
    );
}
