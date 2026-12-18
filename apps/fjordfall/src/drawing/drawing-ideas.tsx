import { Check } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';

import { layerLimit } from '../layers/drawing-layers.ts';
import { DrawingPixels } from '../layers/drawing-pixels.tsx';
import { addStarter } from '../layers/editable-starters.ts';
import { inkBounds } from '../layers/selection/drawing-selection.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { computeDrawingIdeas, type DrawingIdea } from './compute-drawing-ideas.ts';
import { createSketch, type Sketch } from './extrusion.ts';
import './drawing-ideas.css';

interface DrawingIdeasProps {
    readonly studio: Studio;
    readonly finish: (id?: string) => void;
}

export function DrawingIdeas({ studio, finish }: DrawingIdeasProps) {
    const panel = useRef<HTMLDialogElement>(null);
    const [base] = useState(studio.snapshot().world);
    const drawing = base.sketch;
    const [ideas] = useState(() => computeDrawingIdeas(drawing.grid));
    const [choice, choose] = useState(ideas[0]);
    const [error, warn] = useState('');
    useLayoutEffect(() => panel.current?.showModal(), []);

    function keep() {
        if (resolveIdeaObstacle(studio, base, choice)) {
            return;
        }
        const id = studio.nextId();
        const grid = choice.grid.map((ink, i) => drawing.grid[i] ? 0 : ink);
        const next = addStarter(drawing, { ...createSketch(), depth: drawing.depth, grid, layerName: choice.name }, id);
        if (typeof next === 'string') {
            warn(next);
        }
        else if (studio.paint(next)) {
            finish(id);
        }
        else {
            warn(studio.snapshot().notice || 'Could not keep this idea.');
        }
    }

    const reason = resolveIdeaObstacle(studio, base, choice);
    return (
        <dialog className="drawing-ideas" aria-label="Make it magical" ref={panel} onClose={() => finish()}>
            <strong>Make it magical</strong>
            {choice && <IdeaPicture drawing={{ ...drawing, grid: choice.grid }} />}
            <div role="group" aria-label="Drawing ideas" className="idea-list">
                {ideas.map((idea) => (
                    <button
                        key={idea.name}
                        aria-pressed={idea === choice}
                        onClick={() => choose(idea)}
                    >
                        <IdeaPicture drawing={{ ...drawing, grid: idea.grid }} />
                        {idea.name}
                        {idea === choice && <Check aria-hidden size={16} />}
                    </button>
                ))}
            </div>
            <small role="status">{reason || error || 'Your drawing stays underneath on its own layer.'}</small>
            <div className="selection-controls">
                <button onClick={() => finish()}>Cancel</button>
                <button className="primary" disabled={!!reason} onClick={keep}>Keep idea</button>
            </div>
        </dialog>
    );
}

function resolveIdeaObstacle(studio: Studio, base: FjordWorld, choice: DrawingIdea | undefined) {
    const world = studio.snapshot().world;
    const drawing = base.sketch;
    if (world.id !== base.id || world.sketch !== drawing || studio.selection || studio.room) {
        return 'Drawing changed. Reopen the wand.';
    }
    if (drawing.layers?.length === layerLimit) {
        return 'All eight layers are in use. Free a layer first.';
    }
    if ((!drawing.layers && Object.keys(drawing.overrides).length) || drawing.faceInks || drawing.faceFinishes) {
        return 'Keep your 3D edits. Try the wand on a new drawing.';
    }
    return choice ? '' : 'Leave more room around your drawing. Try a smaller shape near the middle.';
}

function IdeaPicture({ drawing }: { readonly drawing: Sketch; }) {
    const { left, top, width, height } = inkBounds(drawing.grid);
    return (
        <svg aria-hidden viewBox={`${left - 2} ${top - 2} ${width + 4} ${height + 4}`}>
            <DrawingPixels drawing={drawing} />
        </svg>
    );
}
