import {
    Check,
    ChevronRight,
    X
} from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { useSoundSettings } from '../controls/settings/device-settings.tsx';
import type { SoundBank } from '../controls/sound-bank.ts';
import { RuleEditor, type RuleFocus } from '../rules/rule-editor.tsx';
import { SoundPicker } from '../rules/sound-picker.tsx';
import type { FjordWorld } from '../world/fjord-world.ts';
import { AbilityIcon } from './ability-icon.tsx';
import {
    abilities,
    abilityConflict,
    abilityLabel,
    controlsMotion,
    isTravelControl,
    setAbility,
    type Ability,
    type AbilitySettings
} from './ability.ts';
import { DemoButton } from './demo-button.tsx';
import { PortalPicker } from './portal-picker.tsx';
import { TravelAppearance } from './travel-appearance.tsx';
import { groundSpeed } from './travel-design.ts';
import { WorldEffectChoice, WorldEffectSettings } from './world-effect-settings.tsx';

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
export function AbilityEditor(focus: AbilityFocus) {
    const { item, studio } = focus;
    const { world } = studio.snapshot();
    const [choice, select] = useState<
        | { name: Ability; item: RuleFocus['item']; }
        | { name: 'World effect'; item: RuleFocus['item']; world: FjordWorld; }
    >();
    // Undo can restore a game without replacing the selected drawing.
    const staleEffect = choice?.name === 'World effect' && choice.world !== world;
    if (choice && (choice.item !== item || staleEffect)) {
        select(undefined);
    }
    const name = choice?.name;
    const [advanced, open] = useState(false);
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
    if (name === 'World effect') {
        return <WorldEffectSettings {...focus} close={() => select(undefined)} />;
    }
    if (name) {
        return <Settings {...focus} name={name} close={() => select(undefined)} />;
    }
    return (
        <>
            <h2>What can {item.name} do?</h2>
            <WorldEffectChoice {...focus} open={() => select({ name: 'World effect', item, world })} />
            <div className="ability-grid">
                {abilities.map((ability) => {
                    const active = !!item.abilities?.enabled.includes(ability);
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
function SettingsHeader({ name, close }: Pick<SettingsProps, 'name' | 'close'>) {
    const header = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (name === 'Drive') {
            header.current?.scrollIntoView({ block: 'start' });
        }
    }, [name]);

    return (
        <div className="row" ref={header}>
            <AbilityIcon name={name} />
            <h2>{abilityLabel(name)}</h2>
            <button autoFocus onClick={close} aria-label="Close settings">
                <X />
            </button>
        </div>
    );
}
function Settings(props: SettingsProps) {
    const { item, studio, name, close, audio } = props;
    const [draft, change] = useState(() => setAbility(item, name, true));
    const settings = draft.abilities!;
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
        (item.behavior && ['Move', 'Follow'].includes(name) &&
            'Turn off autonomous behavior in Shape before testing this movement.');

    return (
        <>
            <SettingsHeader name={name} close={close} />
            {name === 'Drive' && !studio.room && (
                <TravelAppearance editGround name={name} item={draft} change={change} />
            )}
            <p>{help[name]}</p>
            {!trialIssue && <DemoButton name={name} item={draft} studio={studio} audio={audio} />}

            {name === 'Fly' && !studio.room && <TravelAppearance name={name} item={draft} change={change} />}
            <MovementSettings name={name} draft={draft} change={change} settings={settings} patch={patch} />
            <EffectSettings name={name} draft={draft} change={change} settings={settings} patch={patch} />
            {name === 'Play sound' && <SoundSettings settings={settings} patch={patch} audio={audio} />}
            {name === 'Move' && <RouteSettings item={item} settings={settings} patch={patch} />}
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
            {trialIssue && <p role="alert">{trialIssue}</p>}

            <AbilityActions {...props} draft={draft} trialBlocked={!!trialIssue} blocked={!!conflict} />
        </>
    );
}

interface SettingFields {
    readonly settings: AbilitySettings;
    readonly patch: (values: Partial<AbilitySettings>) => void;
}

interface DraftFields extends SettingFields {
    readonly name: Ability;
    readonly draft: RuleFocus['item'];
    readonly change: (draft: RuleFocus['item']) => void;
}

function MovementSettings({ name, draft, change, settings, patch }: DraftFields) {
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

function EffectSettings({ name, draft, change, settings, patch }: DraftFields) {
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

function SoundSettings({ settings, patch, audio }: SettingFields & { readonly audio: SoundBank; }) {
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

function RouteSettings({ settings, patch, item }: SettingFields & Pick<RuleFocus, 'item'>) {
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

interface AbilityActionsProps extends SettingsProps {
    readonly draft: RuleFocus['item'];
    readonly trialBlocked: boolean;
    readonly blocked: boolean;
}

function AbilityActions({ studio, item, name, audio, draft, trialBlocked, blocked, close }: AbilityActionsProps) {
    const active = item.abilities?.enabled.includes(name);
    function keep(model: RuleFocus['item']) {
        if (studio.selection === item && studio.update(model)) {
            close();
        }
    }
    const busy = studio.snapshot().busy;
    return (
        <>
            {active && (
                <button disabled={busy} onClick={() => keep(setAbility(item, name, false))}>Remove ability</button>
            )}
            {!active && isTravelControl(name) && !studio.room && draft.travelDesign !== item.travelDesign && (
                <button
                    disabled={busy}
                    onClick={() => keep({ ...item, travelDesign: draft.travelDesign })}
                >
                    Keep appearance only
                </button>
            )}
            <div className="row try-actions">
                <button
                    disabled={busy || trialBlocked}
                    onClick={() => {
                        audio.unlock();
                        studio.tryObject(draft, name);
                    }}
                >
                    Try {abilityLabel(name)}
                </button>
                <button className="primary" disabled={busy || blocked} onClick={() => keep(draft)}>
                    Keep ability
                </button>
            </div>
        </>
    );
}
