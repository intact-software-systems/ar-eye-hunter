import { RotateCcw, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Sketch } from '../drawing/extrusion.ts';
import { bindDrawingRenderer } from './bind-drawing-renderer.ts';

export interface DrawingFeed {
    latest: Sketch;
    render?: (sketch: Sketch) => void;
}
interface LiveProps {
    readonly feed: RefObject<DrawingFeed>;
    readonly hide: () => void;
}
export function LiveDrawing({ feed, hide }: LiveProps) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const drag = useRef<{ id: number; x: number; y: number; } | undefined>(undefined);
    const renderer = useRef<ReturnType<typeof bindDrawingRenderer> | undefined>(undefined);
    const [label, report] = useState('Draw to preview');
    const [generation, retry] = useState(0);
    useLayoutEffect(() => {
        const node = canvas.current!;
        const source = feed.current;
        function stop() {
            source.render = undefined;
            renderer.current?.dispose();
            renderer.current = undefined;
        }
        function lost(e: Event) {
            e.preventDefault();
            stop();
            report('Preview paused');
        }
        function restore() {
            retry((n) => n + 1);
        }
        try {
            renderer.current = bindDrawingRenderer(node, report);
            source.render = renderer.current.show;
            source.render(source.latest);
        }
        catch {
            stop();
            report('3D unavailable');
        }
        node.addEventListener('webglcontextlost', lost);
        node.addEventListener('webglcontextrestored', restore);
        return () => {
            node.removeEventListener('webglcontextlost', lost);
            node.removeEventListener('webglcontextrestored', restore);
            stop();
        };
    }, [feed, generation]);
    const unavailable = label === '3D unavailable' || label === 'Preview paused';
    return (
        <aside className="live-drawing">
            <div className="preview-model">
                <canvas
                    ref={canvas}
                    tabIndex={0}
                    aria-label="Rotate drawing in 3D"
                    title="Drag or use arrow keys to rotate"
                    onPointerDown={(e) => {
                        if (!e.isPrimary) {
                            return;
                        }
                        e.currentTarget.setPointerCapture(e.pointerId);
                        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
                    }}
                    onLostPointerCapture={() => {
                        drag.current = undefined;
                    }}
                    onPointerMove={(e) => {
                        const from = drag.current;
                        if (!from || from.id !== e.pointerId) {
                            return;
                        }
                        renderer.current?.rotate((from.x - e.clientX) * .018, (e.clientY - from.y) * .018);
                        from.x = e.clientX;
                        from.y = e.clientY;
                    }}
                    onKeyDown={(e) => {
                        const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
                        const dy = Number(e.key === 'ArrowUp') - Number(e.key === 'ArrowDown');
                        if (!dx && !dy) {
                            return;
                        }
                        e.preventDefault();
                        renderer.current?.rotate(dx * Math.PI / 8, dy * Math.PI / 8);
                    }}
                />
                <span className="rotate-hint" role={unavailable ? 'status' : undefined}>
                    {unavailable ? label : 'Drag to rotate'}
                </span>
            </div>
            <div className="row">
                <button aria-label="Reset preview" onClick={() => renderer.current?.reset()}>
                    <RotateCcw />
                </button>
                {!unavailable && <small>{label}</small>}
                <button aria-label="Hide preview" onClick={hide}>
                    <X />
                </button>
            </div>
        </aside>
    );
}
