import { X } from 'lucide-react';

import { useSoundSettings } from '../controls/settings/device-settings.tsx';
import type { SoundBank } from '../controls/sound-bank.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import { SoundPicker } from '../rules/sound-picker.tsx';
import {
    controlsMotion,
    type Ability,
    type AbilitySettings
} from './ability.ts';
import { groundSpeed } from './travel/travel-design.ts';

interface SettingFields {
    readonly settings: AbilitySettings;
    readonly patch: (values: Partial<AbilitySettings>) => void;
}

interface DraftFields extends SettingFields {
    readonly name: Ability;
    readonly draft: RuleFocus['item'];
    readonly change: (draft: RuleFocus['item']) => void;
}

export function MovementSettings({ name, draft, change, settings, patch }: DraftFields) {
    return (
        <>
            {(controlsMotion(name) || name === 'Move' || name === 'Follow') && (
                <label>
                    Speed · {Math.round(draft.speed * 3.6)} km/h<input
                        type="range"
                        min="1"
                        max="16"
                        value={draft.speed}
                        onChange={(e) => change({ ...draft, speed: Number(e.target.value) })}
                    />
                </label>
            )}
            {name === 'Drive' && draft.travelDesign?.gait && (
                <small>{draft.travelDesign.gait.kind} · {Math.round(groundSpeed(draft) * 3.6)} km/h on land</small>
            )}
            {controlsMotion(name) && (['horn', 'lights'] as const).map((key) => (
                <label key={key}>
                    {key === 'horn' ? 'Horn' : 'Lights'}
                    <input
                        type="checkbox"
                        checked={settings[key]}
                        onChange={(e) => patch({ [key]: e.target.checked })}
                    />
                </label>
            ))}
            {name === 'Bounce' && (
                <label>
                    Launch speed · {settings.strength} m/s<input
                        type="range"
                        min="1"
                        max="20"
                        value={settings.strength}
                        onChange={(e) => patch({ strength: Number(e.target.value) })}
                    />
                </label>
            )}
        </>
    );
}

export function EffectSettings({ name, draft, change, settings, patch }: DraftFields) {
    return (
        <>
            {name === 'Light up' && (
                <label>
                    Light colour<input
                        type="color"
                        value={draft.light}
                        onChange={(e) => change({ ...draft, light: e.target.value })}
                    />
                </label>
            )}
            {name === 'Spin' && (
                <>
                    <label>
                        Axis<select
                            value={settings.axis}
                            onChange={(e) => {
                                const axis = e.target.value;
                                if (axis === 'x' || axis === 'y' || axis === 'z') {
                                    patch({ axis });
                                }
                            }}
                        >
                            {['x', 'y', 'z'].map((axis) => <option key={axis}>{axis}</option>)}
                        </select>
                    </label>
                    <label>
                        {settings.spin}°/s<input
                            type="range"
                            min="-360"
                            max="360"
                            value={settings.spin}
                            onChange={(e) => patch({ spin: Number(e.target.value) })}
                        />
                    </label>
                </>
            )}
        </>
    );
}

export function SoundSettings({ settings, patch, audio }: SettingFields & { readonly audio: SoundBank; }) {
    const { sound, busy, change: changeSound } = useSoundSettings();
    return (
        <>
            <SoundPicker value={settings.sound} choose={(sound) => patch({ sound })} />
            <button
                disabled={busy}
                onClick={() => {
                    if (sound.muted) {
                        changeSound({ ...sound, muted: false });
                    }
                    else {
                        audio.unlock();
                    }
                    audio.play(settings.sound);
                }}
            >
                {(sound.muted ? 'Unmute and listen to ' : 'Listen to ') + settings.sound}
            </button>
        </>
    );
}

export function RouteSettings({ settings, patch, item }: SettingFields & Pick<RuleFocus, 'item'>) {
    return (
        <>
            <label>
                Allow a rider<input
                    type="checkbox"
                    checked={!!settings.rideable}
                    onChange={(e) => patch({ rideable: e.target.checked })}
                />
            </label>
            {settings.route.map((point, index) => (
                <div className="row" key={index}>
                    {(['x', 'z'] as const).map((axis) => (
                        <label key={axis}>
                            {axis}
                            <input
                                type="number"
                                value={point[axis]}
                                onChange={(e) =>
                                    patch({
                                        route: settings.route.toSpliced(index, 1, {
                                            ...point,
                                            [axis]: Number(e.target.value)
                                        })
                                    })}
                            />
                        </label>
                    ))}
                    <button
                        aria-label={'Remove point ' + (index + 1)}
                        onClick={() => patch({ route: settings.route.filter((_, i) => i !== index) })}
                    >
                        <X />
                    </button>
                </div>
            ))}
            <button
                disabled={settings.route.length >= 32}
                onClick={() => patch({ route: [...settings.route, { x: item.x + 3, z: item.z }] })}
            >
                Add point
            </button>
        </>
    );
}
