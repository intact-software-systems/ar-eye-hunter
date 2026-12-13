import { useState } from 'react';
import { GRID_SIZE } from '../drawing/extrusion.ts';
import type { Studio } from '../world/studio.ts';
import { DrawingPixels } from './drawing-pixels.tsx';
import { repairOutline } from './outline-repair.ts';

interface RepairProps {
    readonly studio: Studio;
    readonly layer: string;
    readonly close: () => void;
}
export function RepairPreview({ studio, layer, close }: RepairProps) {
    const [base] = useState(() => ({
        sketch: studio.sketch,
        world: studio.snapshot().world.id,
        object: studio.snapshot().selected,
        layer,
        preview: repairOutline(studio.sketch, layer)
    }));
    const { gaps, drawing, error } = base.preview;
    const stale = () =>
        studio.sketch !== base.sketch || studio.snapshot().world.id !== base.world ||
        studio.snapshot().selected !== base.object || base.layer !== layer;
    const message = stale() ? 'Drawing changed. Cancel and try again.' : error;
    return (
        <>
            <strong>Repair outline</strong>
            <small>Close one-pixel gaps between matching colours so Fill stays inside.</small>
            <svg className="repair-preview" aria-label="Outline repair preview" viewBox="0 0 64 64">
                <DrawingPixels drawing={drawing} />
                {gaps.map((i) => (
                    <circle
                        key={i}
                        cx={i % GRID_SIZE + 0.5}
                        cy={Math.floor(i / GRID_SIZE) + 0.5}
                        r={1.6}
                        fill="none"
                        stroke="#60edc3"
                        strokeWidth={0.5}
                    />
                ))}
            </svg>
            <strong role="status">
                {message || (gaps.length === 1 ? '1 gap found' : gaps.length + ' gaps found')}
            </strong>
            {!message && <small>Check the circled spots. Cancel to keep openings you drew on purpose.</small>}
            <div className="selection-controls">
                <button onClick={close}>Cancel</button>
                <button
                    className="primary"
                    disabled={!!message}
                    onClick={() => {
                        if (!stale() && studio.paint(drawing)) {
                            close();
                        }
                    }}
                >
                    Close gaps
                </button>
            </div>
        </>
    );
}
