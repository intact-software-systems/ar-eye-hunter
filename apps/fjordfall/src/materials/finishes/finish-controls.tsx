import { useLayoutEffect, useRef } from 'react';

import {
    colourNames,
    colours,
    surfaceEffects,
    type SurfaceFinish
} from '../../drawing/palette.ts';
import { FinishLibrary } from '../patterns/pattern-library.tsx';
import { MaterialSlider } from '../picker/material-slider.tsx';
import type { FinishChange } from './apply-finish.ts';
import {
    finishFields,
    type computeFinishArea,
    type MixedFinish
} from './finish-area.ts';
interface FinishControlsProps {
    readonly current: SurfaceFinish;
    readonly disabled: boolean;
    readonly clearEffect: boolean;
    readonly mixed?: MixedFinish;
    readonly change: (change: FinishChange) => void;
}
export function FinishControls({ current, disabled, clearEffect, mixed, change }: FinishControlsProps) {
    const { properties, effect } = current;
    return (
        <>
            {mixed?.style
                ? <small>Mixed drawing finishes</small>
                : properties.style && <small>{properties.style}</small>}
            {mixed?.effect && <small>Mixed effects · Sample {effect}</small>}
            <div className="row" style={{ flexWrap: 'wrap' }}>
                {surfaceEffects.map((option) => (
                    <button
                        key={option}
                        aria-pressed={!mixed?.effect && effect === option}
                        disabled={disabled}
                        onClick={() => change({ effect: option })}
                    >
                        {option}
                    </button>
                ))}
                <button
                    aria-pressed={!mixed?.effect && effect === 'None'}
                    disabled={!clearEffect}
                    onClick={() => change({ effect: 'None' })}
                >
                    No effect
                </button>
            </div>
            {!disabled && finishFields.map((field) => (
                <MaterialSlider
                    key={field}
                    name={field[0].toUpperCase() + field.slice(1)}
                    min={0}
                    max={100}
                    step={1}
                    unit="%"
                    current={properties[field]}
                    mixed={!!mixed?.[field]}
                    onCommit={(value) => change({ field, value })}
                />
            ))}
            {!disabled && <FinishLibrary current={current} apply={(file) => change({ preset: file })} />}
        </>
    );
}

export interface FinishRefusal {
    readonly message: string;
}
interface AreaControlsProps {
    readonly area: ReturnType<typeof computeFinishArea>;
    readonly ink: number;
    readonly save: (change: FinishChange | 'reset') => void;
    readonly issue: FinishRefusal | undefined;
}
export function AreaControls({ area, ink, save, issue }: AreaControlsProps) {
    const alert = useRef<HTMLElement>(null);
    useLayoutEffect(() => {
        if (issue) {
            alert.current?.focus({ preventScroll: true });
            alert.current?.scrollIntoView({ block: 'center' });
        }
    }, [issue]);
    const { addresses, name, custom, sample, mixed } = area;
    const count = addresses.length;
    const origin = custom === 0
        ? 'Follows paint'
        : custom === count
        ? 'Custom finish'
        : 'Mixed · ' + custom + ' custom';
    return (
        <>
            <span role="status">
                {name} · {count} {count === 1 ? 'face' : 'faces'}
                <br />Sample · {colourNames[(ink - 1) % colours.length]} · {origin}
            </span>
            {issue && <small role="alert" tabIndex={-1} ref={alert}>{issue.message}</small>}
            <FinishControls current={sample} mixed={mixed} disabled={false} clearEffect={true} change={save} />
            <button disabled={!custom} onClick={() => save('reset')}>Use paint finish</button>
        </>
    );
}
