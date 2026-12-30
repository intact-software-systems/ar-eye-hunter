import { useState } from 'react';

import { AREA, GRID_SIZE } from '../../drawing/extrusion.ts';
import { DrawingPixels } from '../../layers/drawing-pixels.tsx';
import { cursorAfterKey } from '../../terrain/map/cursor-after-key.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { paintMotion, type PaintedMotion } from './painted-motion.ts';
import { paintedSurface } from './wheel-pixels.ts';

interface JointProps extends Pick<PaintedMotion, 'item' | 'name'> {
    readonly prior?: PaintedMotion;
    readonly nextId: () => string;
    readonly preview: (model: WorldObject, painting: PaintedMotion) => void;
    readonly back: () => void;
}

export function PaintedJoints({ item, name, nextId, prior, preview, back }: JointProps) {
    const [ids] = useState(() => prior?.ids ?? [nextId(), nextId()]);
    const [surface] = useState(() => paintedSurface(item));
    const [joints, mark] = useState<readonly number[]>(prior?.joints ?? []);
    const [cursor, aim] = useState(AREA / 2 + GRID_SIZE / 2);
    const [forward, face] = useState(prior?.forward ?? item.forward);
    const noun = name === 'Drive' ? 'wheel centres' : name === 'Fly' ? 'wing hinges' : 'leg joints';
    const painting = { item: { ...item, forward }, name, ids, forward, joints };
    const proposal = joints.length === 2 ? paintMotion(painting) : undefined;
    function pick(pixel: number) {
        aim(pixel);
        if (surface.grid[pixel]) {
            mark(joints.length === 2 ? [pixel] : [...joints, pixel]);
        }
    }
    return (
        <div className="painted-joints">
            <strong>Tap two {noun}</strong>
            <JointMap painting={painting} surface={surface} cursor={cursor} aim={aim} pick={pick} />
            <small role="status">
                {typeof proposal === 'string' ? proposal : joints.length + ' of 2 · Arrows to move, Space to mark'}
            </small>
            <Nose forward={forward} face={face} />
            <div className="row">
                <button onClick={back}>{prior ? 'Back to preview' : 'Back to kit'}</button>
                <button disabled={!joints.length} onClick={() => mark(joints.slice(0, -1))}>Undo</button>
                <button
                    className="primary"
                    disabled={typeof proposal !== 'object'}
                    onClick={() => typeof proposal === 'object' && preview(proposal, painting)}
                >
                    Preview motion
                </button>
            </div>
        </div>
    );
}

export function Nose({ forward, face }: { readonly forward: number; readonly face: (value: number) => void; }) {
    return (
        <div className="row" role="group" aria-label="Direction of travel">
            <button aria-label="Nose left" aria-pressed={forward === 1} onClick={() => face(1)}>← Left</button>
            <button aria-pressed={forward === 0} onClick={() => face(0)}>Front</button>
            <button aria-label="Nose right" aria-pressed={forward === 3} onClick={() => face(3)}>
                Right →
            </button>
        </div>
    );
}

interface JointMapProps {
    readonly painting: PaintedMotion;
    readonly surface: ReturnType<typeof paintedSurface>;
    readonly cursor: number;
    readonly aim: (pixel: number) => void;
    readonly pick: (pixel: number) => void;
}
function JointMap({ painting: { item, forward, joints }, surface, cursor, aim, pick }: JointMapProps) {
    return (
        <svg
            role="application"
            aria-label="Mark moving parts"
            viewBox="0 0 64 64"
            tabIndex={0}
            onClick={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                const x = Math.floor((event.clientX - box.left) * GRID_SIZE / box.width);
                const y = Math.floor((event.clientY - box.top) * GRID_SIZE / box.height);
                pick(x + y * GRID_SIZE);
            }}
            onKeyDown={(event) => {
                const moved = cursorAfterKey(cursor, event.key);
                if (moved !== undefined) {
                    aim(moved);
                }
                else if (event.key === 'Enter' || event.key === ' ') {
                    pick(cursor);
                }
                else {
                    return;
                }
                event.preventDefault();
            }}
        >
            <DrawingPixels drawing={{ ...item.sketch, grid: surface.grid }} />
            {(forward === 1 || forward === 3) && (
                <path
                    role="img"
                    aria-label={forward === 3 ? 'Travels right' : 'Travels left'}
                    transform={forward === 1 ? 'translate(64 0) scale(-1 1)' : undefined}
                    d="M48 7 H56 V4 L62 9 L56 14 V11 H48 Z"
                    fill="#ffda86"
                    stroke="#102532"
                    strokeWidth={.6}
                    pointerEvents="none"
                />
            )}
            {joints.map((pixel, i) => (
                <circle
                    key={i}
                    cx={pixel % GRID_SIZE + .5}
                    cy={Math.floor(pixel / GRID_SIZE) + .5}
                    r={1.6}
                    stroke="#102532"
                    strokeWidth={.5}
                    fill="#ffda86"
                />
            ))}
            <JointCursor pixel={cursor} />
        </svg>
    );
}
function JointCursor({ pixel }: { readonly pixel: number; }) {
    return (
        <circle
            className="aim"
            cx={pixel % GRID_SIZE + .5}
            cy={Math.floor(pixel / GRID_SIZE) + .5}
            r={2}
            stroke="white"
            fill="none"
        />
    );
}
