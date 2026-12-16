import { useId } from 'react';

import {
    seasons,
    weatherChoices,
    type Terrain
} from '../landscapes.ts';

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

interface SeasonChoiceProps {
    readonly value: Pick<Terrain, 'season' | 'iceWalking'>;
    readonly change: (settings: Pick<Terrain, 'season' | 'iceWalking'>) => void;
}

export function SeasonChoice({ value, change }: SeasonChoiceProps) {
    const hint = useId();
    return (
        <>
            <TerrainChoice
                label="Season"
                choices={['Original', ...seasons] as const}
                value={value.season ?? 'Original'}
                change={(season) => change(season === 'Original' ? {} : { season })}
            />
            {value.season === 'Winter' && (
                <>
                    <label>
                        Skate on frozen lakes
                        <input
                            type="checkbox"
                            aria-describedby={hint}
                            checked={value.iceWalking ?? false}
                            onChange={(event) => change({ season: 'Winter', iceWalking: event.currentTarget.checked })}
                        />
                    </label>
                    <small id={hint}>
                        You can already walk across water. Skate to glide faster on foot in solo free play only.
                    </small>
                </>
            )}
        </>
    );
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
