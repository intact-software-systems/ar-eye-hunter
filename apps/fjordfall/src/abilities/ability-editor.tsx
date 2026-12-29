import {
    Check,
    ChevronRight,
    X
} from 'lucide-react';
import {
    useContext,
    useId,
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { SoundBank } from '../controls/sound-bank.ts';
import { ChallengeGoalContext, useWorkshopStep } from '../drawing/guide/challenge-hints.tsx';
import { RuleEditor, type RuleFocus } from '../rules/rule-editor.tsx';
import type { FjordWorld } from '../world/fjord-world.ts';
import {
    EffectSettings,
    MovementSettings,
    RouteSettings,
    SoundSettings
} from './ability-fields.tsx';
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
import { TravelAppearance } from './travel/travel-appearance.tsx';
import { WhatIf } from './what-if.tsx';
import { WorldEffectChoice, WorldEffectSettings } from './world-effect-settings.tsx';

const help: Record<Ability, string> = {
    Drive: 'Steer your creation across the ground.',
    Fly: 'Lift off and steer through the sky.',
    Float: 'Sail across water.',
    'Light up': 'Switch a coloured light on and off.',
    'Play sound': 'Play a sound when someone uses this creation.',
    Bounce: 'Launch players on contact. To move the creation up and down, choose Play in world → Bob.',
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

type AbilityChoice =
    | { readonly name: Ability; readonly item: RuleFocus['item']; }
    | { readonly name: 'World effect'; readonly item: RuleFocus['item']; readonly world: FjordWorld; };

function revealStep(button: HTMLButtonElement | null) {
    button?.scrollIntoView({ block: 'center' });
}

export function AbilityEditor(focus: AbilityFocus) {
    const { item, studio } = focus;
    const { world, mode, editing } = studio.snapshot();
    const [choice, select] = useState<AbilityChoice>();
    // Undo can restore a game without replacing the selected drawing.
    const staleEffect = choice?.name === 'World effect' && choice.world !== world;
    if (choice && (choice.item !== item || staleEffect)) {
        select(undefined);
    }
    const name = choice?.name;
    const [advanced, open] = useState(false);
    function returnToAbilities() {
        studio.pickTarget();
        open(false);
    }
    if (advanced) {
        return (
            <>
                <button onClick={returnToAbilities}>Back to abilities</button>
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
            {mode === 'Build' && (!studio.room && !editing && !world.game
                ? <h2 className="powers-hint">Walk, crawl or swim? Open Powers</h2>
                : <h2>What can {item.name} do?</h2>)}
            <WhatIf key={item.id} studio={studio} item={item} />
            <div className="ability-shortcuts">
                <WorldEffectChoice {...focus} open={() => select({ name: 'World effect', item, world })} />
                <button onClick={() => open(true)}>
                    Advanced rules · {item.rules.length}
                    <ChevronRight />
                </button>
            </div>
            <AbilityGrid item={item} choose={select} />
            <PortalPicker {...focus} />
        </>
    );
}
interface GridProps {
    readonly item: RuleFocus['item'];
    readonly choose: (choice: AbilityChoice) => void;
}
function AbilityGrid({ item, choose }: GridProps) {
    const goal = useContext(ChallengeGoalContext);
    const label = useId();
    return (
        <>
            <small>
                <span id={label}>Ability settings for this creation</span> ↓
            </small>
            <div className="ability-grid" role="group" aria-labelledby={label}>
                {abilities.map((ability) => {
                    const active = !!item.abilities?.enabled.includes(ability);
                    return (
                        <button
                            key={ability}
                            aria-current={goal === ability ? 'step' : undefined}
                            ref={goal === ability ? revealStep : undefined}
                            aria-label={abilityLabel(ability)}
                            aria-pressed={active}
                            onClick={() => choose({ name: ability, item })}
                        >
                            <AbilityIcon name={ability} />
                            {abilityLabel(ability)}
                            {active && <Check className="check" />}
                        </button>
                    );
                })}
            </div>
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
    const view = studio.snapshot();
    const destinations = view.world.objects.filter((other) => other.id !== item.id);
    const missingRoute = name === 'Move' && !settings.route.length;
    const missingTarget = name === 'Teleport' && !destinations.some((other) => other.id === settings.destination);
    const switchingSwimmer = item.swim && controlsMotion(name) && view.mode === 'Build' &&
        !studio.room && !view.world.game && !view.pending;
    const conflict = abilityConflict(draft) ||
        (switchingSwimmer && 'To switch from Swim, choose Edit creation → Powers → ' + name + '.') ||
        (missingRoute && 'Add a point to tell your creation where to go.') ||
        (missingTarget &&
            (destinations.length
                ? 'Choose a destination first.'
                : 'Place another creation in the world first. Then choose it as the destination.'));
    const trialIssue = conflict ||
        (name === 'Spin' && !settings.spin && 'Choose a speed above or below zero to try spinning.') ||
        (item.behavior && ['Move', 'Follow'].includes(name) &&
            'Open Autonomous behavior and choose None before testing this movement.');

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

interface AbilityActionsProps extends SettingsProps {
    readonly draft: RuleFocus['item'];
    readonly trialBlocked: boolean;
    readonly blocked: boolean;
}

function AbilityActions({ studio, item, name, audio, draft, trialBlocked, blocked, close }: AbilityActionsProps) {
    const goal = useContext(ChallengeGoalContext);
    const current = useWorkshopStep(goal === name ? 'Keep ability' : undefined);
    const active = item.abilities?.enabled.includes(name);
    function keep(model: RuleFocus['item']) {
        if (studio.selection === item && studio.update(model)) {
            close();
        }
    }
    const busy = studio.snapshot().busy;
    return (
        <>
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
                <button
                    aria-current={current}
                    ref={current ? revealStep : undefined}
                    className="primary"
                    disabled={busy || blocked}
                    onClick={() => keep(draft)}
                >
                    Keep ability
                </button>
            </div>
            {active && (
                <button disabled={busy} onClick={() => keep(setAbility(item, name, false))}>Remove ability</button>
            )}
        </>
    );
}
