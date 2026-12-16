import { personalities, type Swimming } from '../play/swimming/swim.ts';

interface PersonalityProps {
    readonly value: Swimming['personality'];
    readonly choose: (value: Swimming['personality']) => void;
}
export function PersonalityPicker({ value, choose }: PersonalityProps) {
    return (
        <label>
            Personality<select
                aria-label="Personality"
                value={value}
                onChange={(event) => {
                    const next = personalities.find((entry) => entry === event.target.value);
                    if (next) {
                        choose(next);
                    }
                }}
            >
                {personalities.map((name) => <option key={name}>{name}</option>)}
            </select>
        </label>
    );
}
