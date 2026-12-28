import { useState } from 'react';

import { instruments, type sounds } from './rule-actions.ts';
import { scoreOf } from './tunes.ts';

interface SoundPickerProps {
    readonly value: typeof sounds[number];
    readonly choose: (sound: typeof sounds[number]) => void;
}
export function SoundPicker({ value, choose }: SoundPickerProps) {
    const [original] = useState(value);
    const tune = scoreOf(value) ? value : original;
    const choices = scoreOf(tune) ? [...instruments, tune] : instruments;
    return (
        <label>
            Sound<select
                aria-label="Sound"
                value={value}
                onChange={(event) => {
                    const sound = choices.find((choice) => choice === event.target.value);
                    if (sound) {
                        choose(sound);
                    }
                }}
            >
                {choices.map((sound) => <option key={sound}>{sound}</option>)}
            </select>
        </label>
    );
}
