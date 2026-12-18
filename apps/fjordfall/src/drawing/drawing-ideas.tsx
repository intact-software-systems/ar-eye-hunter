import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';

import { layerLimit } from '../layers/drawing-layers.ts';
import { DrawingPixels } from '../layers/drawing-pixels.tsx';
import { addStarter } from '../layers/editable-starters.ts';
import { inkBounds } from '../layers/selection/drawing-selection.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { ColourPicker } from './colour-picker.tsx';
import {
    computeDrawingIdeas,
    computeDrawingMix,
    drawingParts,
    type DrawingIdea,
    type DrawingMix
} from './compute-drawing-ideas.ts';
import { createSketch, type Sketch } from './extrusion.ts';
import { surpriseMix } from './surprise-mix.ts';
import './drawing-ideas.css';

interface DrawingIdeasProps {
    readonly layer: string;
    readonly studio: Studio;
    readonly finish: (id?: string) => void;
}

function useIdeas(studio: Studio, finish: DrawingIdeasProps['finish']) {
    const [base] = useState(studio.snapshot().world);
    const drawing = base.sketch;
    const [ideas] = useState(() => computeDrawingIdeas(drawing.grid));
    const [selected, select] = useState<DrawingIdea | undefined>(ideas[0]);
    const [mix, setMix] = useState<DrawingMix>();
    const choice = mix ? computeDrawingMix(drawing.grid, mix) : selected;
    const [error, warn] = useState('');

    function choose(next: DrawingIdea) {
        warn('');
        select(next);
    }

    function change(next?: DrawingMix) {
        warn('');
        setMix(next);
    }

    function stale() {
        const world = studio.snapshot().world;
        return world.id !== base.id || world.sketch !== drawing || studio.selection || studio.room
            ? 'Drawing changed. Reopen the wand.'
            : '';
    }
    function keep() {
        if (!choice || stale() || resolveIdeaObstacle(base)) {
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

    function surprise() {
        const next = surpriseMix(drawing.grid, choice?.mix);
        if (next) {
            change(next);
        }
        else {
            warn('No other mix fits. Try a smaller shape.');
        }
    }

    const reason = stale() || resolveIdeaObstacle(base);
    return { drawing, mix, change, choice, ideas, selected, choose, stale, reason, keep, error, surprise };
}

export function DrawingIdeas({ studio, finish, layer }: DrawingIdeasProps) {
    const panel = useRef<HTMLDialogElement>(null);
    const [palettes, show] = useState(false);
    useLayoutEffect(() => panel.current?.showModal(), []);
    const { drawing, mix, change, choice, ideas, selected, choose, stale, reason, keep, error, surprise } = useIdeas(
        studio,
        finish
    );
    return (
        <dialog className="drawing-ideas" aria-label="Make it magical" ref={panel} onClose={() => finish()}>
            {palettes
                ? (
                    <ColourPicker
                        studio={studio}
                        layer={layer}
                        drawing={drawing}
                        stale={stale}
                        cancel={() => show(false)}
                        finish={finish}
                    />
                )
                : (
                    <>
                        <div className="row">
                            <strong>{mix ? 'Mix parts' : 'Ideas'}</strong>
                            <button onClick={surprise}>Surprise me</button>
                            <button onClick={() => show(true)}>Palettes</button>
                        </div>
                        <IdeaPicture drawing={choice ? { ...drawing, grid: choice.grid } : drawing} />
                        {mix
                            ? <PartChoices mix={mix} change={change} />
                            : <Gallery drawing={drawing} ideas={ideas} selected={selected} choose={choose} />}
                        <small role="status">
                            {reason || error || (choice
                                ? 'Your drawing stays underneath on its own layer.'
                                : mix
                                ? 'Pick a part that fits, or try a different combination.'
                                : 'No whole idea fits. Mix parts or draw a smaller shape near the middle.')}
                        </small>
                        <div className="selection-controls">
                            <button onClick={() => finish()}>Cancel</button>
                            <button
                                onClick={() =>
                                    change(
                                        mix ? undefined : selected?.mix ?? { top: 'None', sides: 'None', feet: 'None' }
                                    )}
                            >
                                {mix ? 'Ideas' : 'Mix parts'}
                            </button>
                            <button className="primary" disabled={!!reason || !choice} onClick={keep}>Keep idea</button>
                        </div>
                    </>
                )}
        </dialog>
    );
}

interface PartChoicesProps {
    readonly mix: DrawingMix;
    readonly change: (mix: DrawingMix) => void;
}

function PartChoices({ mix, change }: PartChoicesProps) {
    return (
        <div className="idea-parts">
            {(['top', 'sides', 'feet'] as const).map((slot) => {
                const names = drawingParts[slot];
                const label = { top: 'Top', sides: 'Sides', feet: 'Feet' }[slot];
                const index = names.indexOf(mix[slot]);
                function select(name: string) {
                    change({ ...mix, [slot]: name });
                }
                return (
                    <div key={slot}>
                        <strong>{label}</strong>
                        <button
                            aria-label={'Previous ' + slot}
                            onClick={() => select(names[(index + names.length - 1) % names.length])}
                        >
                            <ChevronLeft />
                        </button>
                        <select aria-label={label} value={mix[slot]} onChange={(event) => select(event.target.value)}>
                            {names.map((name) => <option key={name}>{name}</option>)}
                        </select>
                        <button aria-label={'Next ' + slot} onClick={() => select(names[(index + 1) % names.length])}>
                            <ChevronRight />
                        </button>
                    </div>
                );
            })}
        </div>
    );
}

interface GalleryProps {
    readonly drawing: Sketch;
    readonly ideas: readonly DrawingIdea[];
    readonly selected: DrawingIdea | undefined;
    readonly choose: (idea: DrawingIdea) => void;
}

function Gallery({ drawing, ideas, selected, choose }: GalleryProps) {
    return (
        <div role="group" aria-label="Drawing ideas" className="idea-list">
            {ideas.map((idea) => (
                <button
                    key={idea.name}
                    aria-pressed={idea === selected}
                    onClick={() => choose(idea)}
                >
                    <IdeaPicture drawing={{ ...drawing, grid: idea.grid }} />
                    {idea.name}
                    {idea === selected && <Check aria-hidden size={16} />}
                </button>
            ))}
        </div>
    );
}

function resolveIdeaObstacle(base: FjordWorld) {
    const drawing = base.sketch;
    if (drawing.layers?.length === layerLimit) {
        return 'All eight layers are in use. Free a layer first.';
    }
    if ((!drawing.layers && Object.keys(drawing.overrides).length) || drawing.faceInks || drawing.faceFinishes) {
        return 'Keep your 3D edits. Try the wand on a new drawing.';
    }
    return '';
}

function IdeaPicture({ drawing }: { readonly drawing: Sketch; }) {
    const { left, top, width, height } = inkBounds(drawing.grid);
    return (
        <svg aria-hidden viewBox={`${left - 2} ${top - 2} ${width + 4} ${height + 4}`}>
            <DrawingPixels drawing={drawing} />
        </svg>
    );
}
