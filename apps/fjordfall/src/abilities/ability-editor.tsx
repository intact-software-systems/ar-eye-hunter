import { Check, ChevronRight, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useSoundSettings } from '../controls/device-settings.tsx';
import type { SoundBank } from '../controls/sound-bank.ts';
import { sounds } from '../rules/object-rule.ts';
import { RuleEditor, type RuleFocus } from '../rules/rule-editor.tsx';
import { portalLabel } from '../world/studio-view.ts';
import { AbilityIcon } from './ability-icon.tsx';
import {
    abilities,
    abilityConflict,
    abilityLabel,
    controlsMotion,
    setAbility,
    type Ability,
    type AbilitySettings
} from './ability.ts';
import { DemoButton } from './demo-button.tsx';

const help: Record<Ability, string> = {
    Drive: 'Steer your creation across the ground.',
    Fly: 'Lift off and steer through the sky.',
    Float: 'Sail across water.',
    'Light up': 'Switch a coloured light on and off.',
    'Play sound': 'Play a sound when someone uses this creation.',
    Bounce: 'Launch players on contact. To move the creation up and down, choose Bring to life → Bob.',
    'Open and close': 'Lift this creation to let someone through.',
    Follow: 'Follow the nearest player.',
    Move: 'Travel between points on a path.',
    'Pick up': 'Carry this creation and drop it somewhere safe.',
    Teleport: 'Step here to travel to another creation.',
    Spin: 'Turn around the centre of this creation.'
};
interface AbilityFocus extends RuleFocus {
    readonly audio: SoundBank;
}
function PortalPicker({ item, studio }: RuleFocus) {
    const hint = useRef<HTMLElement>(null);
    const { world, worlds, portals, mode } = studio.snapshot();
    if (studio.room || mode !== 'Build') {
        return null;
    }
    const options = worlds.filter((slot) => slot.id !== world.id);
    const link = portals.find((p) => p.object === item.id);
    const target = options.find((slot) => slot.id === link?.world);
    return (
        <>
            <label>
                World portal<select
                    aria-label="World portal"
                    style={{ maxWidth: '60%' }}
                    value={link?.world ?? ''}
                    onChange={(event) => {
                        const picker = event.currentTarget;
                        studio.linkPortal(item.id, picker.value);
                        requestAnimationFrame(() => hint.current?.scrollIntoView({ block: 'nearest' }));
                    }}
                >
                    <option value="">Off</option>
                    {link && !target && <option value={link.world}>Missing world</option>}
                    {options.map((slot) => <option key={slot.id} value={slot.id}>{portalLabel(slot, worlds)}</option>)}
                </select>
            </label>
            <small ref={hint}>
                {target
                    ? 'Face this creation in Play and choose Travel to ' + portalLabel(target, worlds) + '.'
                    : link
                    ? 'Choose another world or turn the portal off.'
                    : options.length
                    ? 'Link to another saved world on this device.'
                    : 'Save another world to link it here.'}
            </small>
        </>
    );
}
export function AbilityEditor(focus: AbilityFocus) {
    const [choice, select] = useState<{ name: Ability; item: RuleFocus['item']; }>();
    if (choice && choice.item !== focus.item) {
        select(undefined);
    }
    const name = choice?.name;
    const [advanced, open] = useState(false);
    const { item, studio } = focus;
    if (advanced) {
        return (
            <>
                <button
                    onClick={() => {
                        studio.pickTarget();
                        open(false);
                    }}
                >
                    Back to abilities
                </button>
                <RuleEditor {...focus} />
            </>
        );
    }
    if (name) {
        return <Settings {...focus} name={name} close={() => select(undefined)} />;
    }
    return (
        <>
            <h2>What can {item.name} do?</h2>
            <div className="ability-grid">
                {abilities.map((ability) => {
                    const active = item.abilities?.enabled.includes(ability) ?? false;
                    return (
                        <button
                            key={ability}
                            aria-label={abilityLabel(ability)}
                            aria-pressed={active}
                            onClick={() => select({ name: ability, item })}
                        >
                            <AbilityIcon name={ability} />
                            {abilityLabel(ability)}
                            {active && <Check className="check" />}
                        </button>
                    );
                })}
            </div>
            <PortalPicker {...focus} />
            <button onClick={() => open(true)}>
                Advanced rules · {item.rules.length}
                <ChevronRight />
            </button>
        </>
    );
}
interface SettingsProps extends AbilityFocus {
    readonly name: Ability;
    readonly close: () => void;
}
function Settings({ item, studio, name, close, audio }: SettingsProps) {
    const { sound, busy, change: changeSound } = useSoundSettings();
    const [draft, change] = useState(() => setAbility(item, name, true));
    const settings = draft.abilities!;
    const active = item.abilities?.enabled.includes(name);
    function patch(values: Partial<AbilitySettings>) {
        change({ ...draft, abilities: { ...settings, ...values } });
    }
    const destinations = studio.snapshot().world.objects.filter((other) => other.id !== item.id);
    const missingRoute = name === 'Move' && !settings.route.length;
    const missingTarget = name === 'Teleport' && !destinations.some((other) => other.id === settings.destination);
    const conflict = abilityConflict(draft) ||
        (missingRoute && 'Add a point to tell your creation where to go.') ||
        (missingTarget &&
            (destinations.length
                ? 'Choose a destination first.'
                : 'Place another creation in the world first. Then choose it as the destination.'));
    const trialIssue = conflict ||
        (name === 'Spin' && !settings.spin && 'Choose a speed above or below zero to try spinning.') ||
        (item.behavior && (name === 'Move' || name === 'Follow') &&
            'Turn off autonomous behavior in Shape before testing this movement.');

    return (
        <>
            <div className="row">
                <AbilityIcon name={name} />
                <h2>{abilityLabel(name)}</h2>
                <button autoFocus onClick={close} aria-label="Close settings">
                    <X />
                </button>
            </div>
            <p>{help[name]}</p>
            {!trialIssue && <DemoButton name={name} item={draft} studio={studio} audio={audio} />}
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
            {name === 'Light up' && (
                <label>
                    Light colour<input
                        type="color"
                        value={draft.light}
                        onChange={(e) => change({ ...draft, light: e.target.value })}
                    />
                </label>
            )}
            {name === 'Play sound' && (
                <label>
                    Sound<select
                        aria-label="Sound"
                        value={settings.sound}
                        onChange={(e) => patch({ sound: e.target.value as AbilitySettings['sound'] })}
                    >
                        {sounds.map((sound) => <option key={sound}>{sound}</option>)}
                    </select>
                </label>
            )}
            {name === 'Play sound' && (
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
            )}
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
            {name === 'Teleport' && (
                <label>
                    Destination<select
                        value={settings.destination}
                        onChange={(e) => patch({ destination: e.target.value })}
                    >
                        <option value="">Choose a creation</option>
                        {destinations.map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}
                    </select>
                </label>
            )}
            {name === 'Spin' && (
                <>
                    <label>
                        Axis<select
                            value={settings.axis}
                            onChange={(e) => patch({ axis: e.target.value as AbilitySettings['axis'] })}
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
            {name === 'Move' && (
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
            )}
            {trialIssue && <p role="alert">{trialIssue}</p>}
            {active && (
                <button
                    onClick={() => {
                        if (studio.update(setAbility(item, name, false))) {
                            close();
                        }
                    }}
                >
                    Remove ability
                </button>
            )}
            <div className="row try-actions">
                <button
                    disabled={!!trialIssue}
                    onClick={() => {
                        audio.unlock();
                        studio.tryObject(draft, name);
                    }}
                >
                    Try {abilityLabel(name)}
                </button>
                <button
                    className="primary"
                    disabled={!!conflict}
                    onClick={() => {
                        if (studio.update(draft)) {
                            close();
                        }
                    }}
                >
                    Keep ability
                </button>
            </div>
        </>
    );
}
