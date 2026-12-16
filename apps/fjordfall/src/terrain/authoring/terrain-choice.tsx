import { useId } from 'react';

import { weatherChoices, type Terrain } from '../landscapes.ts';

interface TerrainChoiceProps<T extends string | number> {
    readonly label: string;
    readonly choices: readonly T[];
    readonly value: T;
    readonly change: (choice: T) => void;
    readonly unit?: string;
    readonly describedBy?: string;
}

interface WeatherChoiceProps {
    readonly value: Terrain['weather'];
    readonly night: boolean;
    readonly minutes: Terrain['dayCycleMinutes'];
    readonly change: (weather: Terrain['weather']) => void;
}

export function WeatherChoice({ value, night, minutes, change }: WeatherChoiceProps) {
    const hint = useId();
    const fixedDay = value === 'Falling stars' && !night && !minutes;
    return (
        <>
            <TerrainChoice
                label="Weather"
                choices={weatherChoices}
                value={value}
                change={change}
                describedBy={fixedDay ? hint : undefined}
            />
            {fixedDay && <small id={hint}>Choose Night or a day cycle to see falling stars.</small>}
        </>
    );
}

export function TerrainChoice<T extends string | number>(
    { label, choices, value, change, unit, describedBy }: TerrainChoiceProps<T>
) {
    return (
        <label>
            {label}
            <select
                aria-describedby={describedBy}
                value={value}
                onChange={(event) => {
                    const selected = choices.find((choice) => String(choice) === event.currentTarget.value);
                    if (selected !== undefined) {
                        change(selected);
                    }
                }}
            >
                {choices.map((choice) => <option key={choice} value={choice}>{choice}{unit}</option>)}
            </select>
        </label>
    );
}
