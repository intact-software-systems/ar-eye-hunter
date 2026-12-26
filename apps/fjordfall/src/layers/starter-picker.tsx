import { useLayoutEffect, useRef, useState } from 'react';

import type { Sketch } from '../drawing/extrusion.ts';
import { IdeaPicture } from '../drawing/idea-picture.tsx';
import type { Studio } from '../world/studio.ts';
import { DrawingPixels } from './drawing-pixels.tsx';
import {
    addStarter,
    starterNames,
    starterVariation
} from './editable-starters.ts';
interface PickerProps {
    readonly studio: Studio;
    readonly trace: (guide: Sketch) => void;
    readonly finish: (id?: string) => void;
}
export function StarterPicker({ studio, finish, trace }: PickerProps) {
    const panel = useRef<HTMLDialogElement>(null);
    const [base] = useState(studio.snapshot().world);
    const [name, select] = useState<typeof starterNames[number]>('Trout');
    const [index, change] = useState(0);
    const [error, warn] = useState('');
    const pattern = starterVariation(name, index);
    const layered = !!base.sketch.layers || base.sketch.grid.some(Boolean);
    const stale = () =>
        studio.snapshot().world.id !== base.id || studio.snapshot().world.sketch !== base.sketch || !!studio.selection;
    useLayoutEffect(() => panel.current?.showModal(), []);
    function choose(value: typeof starterNames[number]) {
        select(value);
        change(0);
    }
    function apply() {
        if (stale()) {
            return;
        }
        const id = studio.nextId();
        const next = addStarter(base.sketch, pattern, id);
        if (typeof next === 'string') {
            warn(next);
            return;
        }
        if (studio.paint(next)) {
            finish(id);
        }
        else {
            warn(studio.snapshot().notice || 'Could not add this starter.');
        }
    }
    return (
        <dialog className="starter-picker" aria-label="Editable starters" ref={panel} onClose={() => finish()}>
            <strong>Choose a starter</strong>
            <StarterList name={name} choose={choose} />
            <svg aria-label={name + ' preview'} viewBox="0 0 64 64">
                <DrawingPixels drawing={pattern} />
            </svg>
            <div className="selection-controls">
                <button disabled={!index} onClick={() => change(0)}>Original</button>
                <button onClick={() => change((index + 1 + Math.floor(Math.random() * 59)) % 60)}>Shuffle</button>
            </div>
            <small role="status">
                {stale()
                    ? 'Drawing changed. Reopen starters.'
                    : error ||
                        (layered ? 'Adds a new layer above your artwork.' : 'Change any pixel after you add it.')}
            </small>
            <div className="selection-controls">
                <button onClick={() => finish()}>Cancel</button>
                <button disabled={stale()} onClick={() => trace(pattern)}>Trace this</button>
                <button disabled={stale() || !!error} className="primary" onClick={apply}>
                    {layered ? 'Add as layer' : 'Use starter'}
                </button>
            </div>
        </dialog>
    );
}

interface StarterListProps {
    readonly name: typeof starterNames[number];
    readonly choose: (value: typeof starterNames[number]) => void;
}
function StarterList({ name, choose }: StarterListProps) {
    return (
        <div className="starter-list">
            {starterNames.map((n) => (
                <button
                    key={n}
                    aria-pressed={name === n}
                    onClick={() => choose(n)}
                >
                    <IdeaPicture drawing={starterVariation(n, 0)} />
                    {n}
                </button>
            ))}
        </div>
    );
}
