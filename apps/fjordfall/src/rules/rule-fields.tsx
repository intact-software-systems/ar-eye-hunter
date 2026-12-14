import type { ObjectPart } from '../parts/part-selection.ts';
import {
    actions,
    animationActions,
    namedActions,
    SELF,
    simpleActions,
    sounds,
    triggers,
    type RuleAction,
    type RuleCondition,
    type RuleTrigger
} from './object-rule.ts';
import { triggerLabels, type RuleDraft } from './rule-draft.ts';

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
    readonly animated: boolean;
    readonly parts?: readonly ObjectPart[];
    readonly action: RuleAction | undefined;
    readonly change: (action: RuleAction | undefined) => void;
}

const conditions: readonly RuleCondition['kind'][] = [
    'Has item',
    'On team',
    'Driving',
    'State is',
    'Count at least',
    'Open',
    'Closed'
];

export function TriggerFields({ draft, change }: RuleFieldsProps) {
    const { when } = draft;
    return (
        <>
            <label>
                When<select
                    autoFocus
                    value={when?.trigger ?? ''}
                    onChange={(event) => change({ ...draft, when: toTrigger(event.target.value) })}
                >
                    <option value="">Choose a trigger</option>
                    {triggers.map((trigger) => <option key={trigger} value={trigger}>{triggerLabels[trigger]}</option>)}
                </select>
            </label>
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

export function ConditionFields({ draft, change }: RuleFieldsProps) {
    const { condition } = draft;
    return (
        <>
            <label>
                If<select
                    value={condition?.kind ?? ''}
                    onChange={(event) => change({ ...draft, condition: toCondition(event.target.value) })}
                >
                    <option value="">Always</option>
                    {conditions.map((kind) => <option key={kind}>{kind}</option>)}
                </select>
            </label>
            {condition && 'name' in condition && (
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

export function ActionFields({ action, change, parts, animated }: ActionFieldsProps) {
    return (
        <>
            <label>
                Then<select
                    value={action?.kind ?? ''}
                    onChange={(event) => change(toAction(event.target.value, action?.target ?? SELF))}
                >
                    <option value="">Choose an action</option>
                    {(animated ? [...actions, ...animationActions] : actions).map((kind) => (
                        <option key={kind}>{kind}</option>
                    ))}
                </select>
            </label>
            {action?.kind === 'Play sound' && (
                <label>
                    Sound<select
                        value={action.sound}
                        onChange={(event) => {
                            const sound = sounds.find((value) => value === event.target.value);
                            if (sound) {
                                change({ ...action, sound });
                            }
                        }}
                    >
                        {sounds.map((sound) => <option key={sound}>{sound}</option>)}
                    </select>
                </label>
            )}
            {action && (action.kind === 'Start animation' || action.kind === 'Stop animation')
                ? (
                    <label>
                        Part<select value={action.name} onChange={(e) => change({ ...action, name: e.target.value })}>
                            <option value="">Choose animated part</option>
                            {parts?.filter((p) => p.clip).map((p) => <option value={p.id} key={p.id}>{p.name}</option>)}
                        </select>
                    </label>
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

function toCondition(value: string): RuleCondition | undefined {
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
        default:
            return { kind };
    }
}

function toAction(value: string, target: string): RuleAction | undefined {
    switch (value) {
        case 'Drive':
            return { kind: value, target: SELF };
        case 'Play sound':
            return { kind: value, target, sound: 'Bell' };
        case 'Wait':
            return { kind: value, target: SELF, seconds: 5 };
        case 'Add count':
            return { kind: value, target, amount: 1 };
    }
    const kind = namedActions.find((entry) => entry === value);
    if (kind) {
        return { kind, name: '', target: kind === 'Join team' || kind === 'Give item' ? SELF : target };
    }
    const simple = simpleActions.find((entry) => entry === value);
    return simple ? { kind: simple, target } : undefined;
}
