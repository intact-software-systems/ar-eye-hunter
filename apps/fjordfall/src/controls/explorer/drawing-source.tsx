import { useState } from 'react';

import { useAvailableDrawings, type DrawingChoice } from '../../library/available-drawings.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { Studio } from '../../world/studio.ts';
import './drawing-source.css';

export function useDrawingSource(studio: Studio, paper?: DrawingChoice) {
    const library = useAvailableDrawings(studio);
    const [index, choose] = useState(0);
    const [error, report] = useState('');
    const draft = studio.snapshot().draft;
    const available = library && draft
        ? [{ label: draft.name + ' · Current draft', item: draft }, ...library.choices]
        : library?.choices;
    const choices = available && paper ? [paper, ...available] : available;
    function select(value: number) {
        choose(value);
        report('');
    }
    return {
        source: { choices, index, select },
        item: choices?.[index]?.item,
        notice: error || library?.notice,
        report
    };
}

interface Source {
    readonly choices: readonly DrawingChoice[] | undefined;
    readonly index: number;
    readonly select: (value: number) => void;
}

export function DrawingSource({ choices, index, select }: Source) {
    if (!choices?.length) {
        return (
            <p className="full">
                {choices ? 'Start drawing and choose Make 3D, then come back here.' : 'Finding drawings…'}
            </p>
        );
    }
    return (
        <label className="full">
            <span className="drawing-source">
                Drawing
                <Thumbnail fit item={choices[index].item} />
            </span>
            <select value={index} onChange={(event) => select(Number(event.target.value))}>
                {choices.map(({ label }, i) => <option key={i} value={i}>{label}</option>)}
            </select>
        </label>
    );
}
