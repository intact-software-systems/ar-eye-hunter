import type { ObjectPart } from '../parts/part-selection.ts';
import {
    SELF,
    triggers,
    variableChecks,
    type RuleCondition,
    type RuleTrigger
} from './object-rule.ts';
import {
    actions,
    animationActions,
    isAnimationAction,
    namedActions,
    simpleActions,
    type RuleAction
} from './rule-actions.ts';
import type { RuleDraft } from './rule-draft.ts';
import { triggerLabels } from './rule-sentence.ts';
import { SoundPicker } from './sound-picker.tsx';

interface RuleFieldsProps {
    readonly draft: RuleDraft;
    readonly change: (draft: RuleDraft) => void;
}

interface NumberFieldProps {
    readonly label: string;
    readonly value: number;
    readonly change: (value: number) => void;
}

interface ActionFieldsProps {
    readonly step: number;
    readonly names: readonly string[];
    readonly animated: boolean;
    readonly parts?: readonly ObjectPart[];
    readonly action: RuleAction | undefined;
    readonly change: (action: RuleAction | undefined) => void;
}

interface VariableNameProps {
    readonly names: readonly string[];
    readonly value: string;
    readonly change: (name: string) => void;
}

const conditions: readonly RuleCondition['kind'][] = [
    'Has item',
    'On team',
    'Driving',
    'State is',
    'Count at least',
    ...variableChecks,
    'Open',
    'Closed'
];

export function TriggerFields({ draft, change }: RuleFieldsProps) {
    const { when } = draft;
    return (
        <>
            <label>
                <strong>When</strong>
                <select
                    autoFocus
                    value={when?.trigger ?? ''}
                    onChange={(event) => change({ ...draft, when: toTrigger(event.target.value) })}
                >
                    <option value="">Choose a trigger</option>
                    {triggers.map((trigger) => <option key={trigger} value={trigger}>{triggerLabels[trigger]}</option>)}
                </select>
            </label>
            {when?.trigger === 'Creation arrives' && (
                <small>
                    Solo play · Fires when another solid drawing touches this one. A drawing already touching counts at
                    the start.
                </small>
            )}
            {when?.trigger === 'Cargo arrives' && (
                <small>
                    Solo play · Fires once on contact with free Push or Lift cargo. A carried parcel must be released
                    first.
                </small>
            )}
            {when?.trigger === 'Timer' && (
                <NumberField
                    label="Every (seconds)"
                    value={when.seconds}
                    change={(seconds) => change({ ...draft, when: { ...when, seconds } })}
                />
            )}
            {when?.trigger === 'Proximity' && (
                <NumberField
                    label="Distance (m)"
                    value={when.radius}
                    change={(radius) => change({ ...draft, when: { ...when, radius } })}
                />
            )}
        </>
    );
}

export function ConditionFields({ draft, change, names }: RuleFieldsProps & { names: readonly string[]; }) {
    const { condition } = draft;
    return (
        <>
            <label>
                <strong>
                    If <small id="rule-optional">optional</small>
                </strong>
                <select
                    aria-label="If"
                    aria-describedby="rule-optional"
                    value={condition?.kind ?? ''}
                    onChange={(event) => change({ ...draft, condition: toCondition(event.target.value, condition) })}
                >
                    <option value="">Always</option>
                    {conditions.map((kind) => <option key={kind}>{kind}</option>)}
                </select>
            </label>
            {condition && 'name' in condition && 'amount' in condition
                ? (
                    <>
                        <VariableName
                            names={names}
                            value={condition.name}
                            change={(name) => change({ ...draft, condition: { ...condition, name } })}
                        />
                        <NumberField
                            label="Compare with"
                            value={condition.amount}
                            change={(amount) => change({ ...draft, condition: { ...condition, amount } })}
                        />
                    </>
                )
                : condition && 'name' in condition && (
                    <label>
                        {condition.kind}
                        <input
                            maxLength={48}
                            value={condition.name}
                            onChange={(event) =>
                                change({ ...draft, condition: { ...condition, name: event.target.value } })}
                        />
                    </label>
                )}
            {condition?.kind === 'Count at least' && (
                <NumberField
                    label="Minimum count"
                    value={condition.amount}
                    change={(amount) => change({ ...draft, condition: { ...condition, amount } })}
                />
            )}
        </>
    );
}

export function ActionFields({ step, action, change, parts, animated, names }: ActionFieldsProps) {
    return (
        <>
            <label>
                <strong>Then {step}</strong>
                <select
                    aria-label="Then"
                    value={action?.kind ?? ''}
                    onChange={(event) => change(toAction(event.target.value, action))}
                >
                    <option value="">Choose an action</option>
                    {(animated ? [...actions, ...animationActions] : actions).map((kind) => (
                        <option key={kind}>{kind}</option>
                    ))}
                </select>
            </label>
            {action?.kind === 'Play sound' && (
                <SoundPicker
                    value={action.sound}
                    choose={(sound) => change({ ...action, sound })}
                />
            )}
            <ActionDetails action={action} change={change} parts={parts} names={names} />
        </>
    );
}

function ActionDetails({ action, change, parts, names }: Omit<ActionFieldsProps, 'animated' | 'step'>) {
    return (
        <>
            {action && isAnimationAction(action)
                ? (
                    <label>
                        Part<select value={action.name} onChange={(e) => change({ ...action, name: e.target.value })}>
                            <option value="">Choose animated part</option>
                            {parts?.filter((p) => p.clip).map((p) => <option value={p.id} key={p.id}>{p.name}</option>)}
                        </select>
                    </label>
                )
                : action && (action.kind === 'Set variable' || action.kind === 'Add to variable')
                ? (
                    <>
                        <VariableName
                            names={names}
                            value={action.name}
                            change={(name) => change({ ...action, name })}
                        />
                        <NumberField
                            label={action.kind === 'Set variable' ? 'Value' : 'Amount'}
                            value={action.amount}
                            change={(amount) => change({ ...action, amount })}
                        />
                    </>
                )
                : action && 'name' in action && (
                    <label>
                        {action.kind}
                        <input
                            maxLength={48}
                            value={action.name}
                            onChange={(event) => change({ ...action, name: event.target.value })}
                        />
                    </label>
                )}
            {action?.kind === 'Wait' && (
                <NumberField
                    label="Seconds"
                    value={action.seconds}
                    change={(seconds) => change({ ...action, seconds })}
                />
            )}
            {action?.kind === 'Add count' && (
                <NumberField
                    label="Amount"
                    value={action.amount}
                    change={(amount) => change({ ...action, amount })}
                />
            )}
        </>
    );
}

function VariableName({ names, value, change }: VariableNameProps) {
    return (
        <>
            <label>
                Variable name<input
                    value={value}
                    maxLength={48}
                    placeholder="Power"
                    onChange={(event) => change(event.target.value)}
                />
            </label>
            {names.length > 0 && (
                <div className="targets">
                    {names.map((name) => (
                        <button key={name} aria-pressed={value === name} onClick={() => change(name)}>
                            Use {name}
                        </button>
                    ))}
                </div>
            )}
            <p>Each creation starts with zero. Values stay between −9999 and 9999.</p>
        </>
    );
}

function NumberField({ label, value, change }: NumberFieldProps) {
    return (
        <label>
            {label}
            <input
                type="number"
                value={Number.isNaN(value) ? '' : value}
                onChange={(event) => change(event.target.valueAsNumber)}
            />
        </label>
    );
}

function toTrigger(value: string): RuleTrigger | undefined {
    const trigger = triggers.find((entry) => entry === value);
    switch (trigger) {
        case undefined:
            return undefined;
        case 'Timer':
            return { trigger, seconds: 5 };
        case 'Proximity':
            return { trigger, radius: 3 };
        default:
            return { trigger };
    }
}

function toCondition(value: string, previous: RuleCondition | undefined): RuleCondition | undefined {
    const kind = conditions.find((entry) => entry === value);
    switch (kind) {
        case undefined:
            return undefined;
        case 'Has item':
        case 'On team':
        case 'State is':
            return { kind, name: '' };
        case 'Count at least':
            return { kind, amount: 1 };
        case 'Variable equals':
        case 'Variable below':
        case 'Variable at least':
            if (previous && 'name' in previous && 'amount' in previous) {
                return { ...previous, kind };
            }
            return { kind, name: '', amount: 1 };
        default:
            return { kind };
    }
}

function toAction(value: string, previous: RuleAction | undefined): RuleAction | undefined {
    const target = previous?.target ?? SELF;
    switch (value) {
        case 'Drive':
            return { kind: value, target: SELF };
        case 'Play sound':
            return { kind: value, target, sound: 'Bell' };
        case 'Wait':
            return { kind: value, target: SELF, seconds: 5 };
        case 'Add count':
            return { kind: value, target, amount: 1 };
        case 'Set variable':
        case 'Add to variable':
            if (previous?.kind === 'Set variable' || previous?.kind === 'Add to variable') {
                return { ...previous, kind: value };
            }
            return { kind: value, target, name: '', amount: 1 };
    }
    const kind = namedActions.find((entry) => entry === value);
    if (kind) {
        return { kind, name: '', target: kind === 'Join team' || kind === 'Give item' ? SELF : target };
    }
    const simple = simpleActions.find((entry) => entry === value);
    return simple ? { kind: simple, target } : undefined;
}
