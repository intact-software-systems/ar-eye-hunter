import { dayLengths, type Terrain } from './landscapes.ts';

interface Props {
    readonly minutes: Terrain['dayCycleMinutes'];
    readonly change: (minutes: Terrain['dayCycleMinutes']) => void;
}

export function DayCycle({ minutes, change }: Props) {
    return (
        <label>
            Day cycle<select
                className="day-cycle"
                value={minutes ?? 0}
                onChange={(event) => change(dayLengths.find((n) => n === Number(event.target.value)))}
            >
                <option value={0}>Off</option>
                {dayLengths.map((n) => <option key={n} value={n}>{n} minutes</option>)}
            </select>
        </label>
    );
}
