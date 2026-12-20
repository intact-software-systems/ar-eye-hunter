import { useState } from 'react';
interface SliderProps {
    readonly name: string;
    readonly min: number;
    readonly max: number;
    readonly step: number;
    readonly unit: string;
    readonly mixed?: boolean;
    readonly hint?: string;
    readonly current: number;
    readonly onCommit: (value: number) => void;
}
export function MaterialSlider({ name, min, max, step, unit, hint, mixed, current, onCommit }: SliderProps) {
    const [drag, setDrag] = useState<number>();
    function commit(value: number) {
        if (mixed || value !== current) {
            onCommit(value);
        }
    }
    const label = (mixed && drag === undefined ? 'Mixed · Sample ' : '') + (drag ?? current) + unit;
    return (
        <div>
            <label style={{ display: 'grid', gridTemplateColumns: '1fr' }}>
                {name} · {label}
                <input
                    type="range"
                    style={{ width: '100%', margin: 0 }}
                    aria-label={name}
                    aria-valuetext={label}
                    min={min}
                    max={max}
                    step={step}
                    value={drag ?? current}
                    onKeyDown={(event) => {
                        if (
                            mixed &&
                            ((event.key === 'End' && current === max) || (event.key === 'Home' && current === min))
                        ) {
                            event.preventDefault();
                            commit(current);
                        }
                    }}
                    onPointerDown={(event) => {
                        event.currentTarget.setPointerCapture(event.pointerId);
                        setDrag(current);
                    }}
                    onChange={(event) => {
                        const value = event.target.valueAsNumber;
                        if (drag === undefined) {
                            commit(value);
                        }
                        else {
                            setDrag(value);
                        }
                    }}
                    onPointerUp={(event) => {
                        setDrag(undefined);
                        commit(event.currentTarget.valueAsNumber);
                    }}
                    onLostPointerCapture={() => setDrag(undefined)}
                />
            </label>
            {hint && <small>{hint}</small>}
        </div>
    );
}
