import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { actions, drivingPreset, SELF, sounds, triggers, type ObjectRule, type RuleAction } from './object-rule.ts';

export interface RuleFocus {
    readonly studio: Studio;
    readonly item: WorldObject;
}
function targetLabel(action: RuleAction, objects: readonly WorldObject[]) {
    if (action.target === SELF) {
        return 'Self';
    }
    const index = objects.findIndex((item) => item.id === action.target);
    const object = objects[index];
    if (!object) {
        return 'Missing';
    }
    return objects.some((other) => other.id !== object.id && other.name === object.name)
        ? object.name + ' · ' + (index + 1)
        : object.name;
}
function TargetPicker(
    { focus, action, change }: { focus: RuleFocus; action: RuleAction; change: (action: RuleAction) => void; }
) {
    const [search, setSearch] = useState('');
    const { studio, item: source } = focus;
    const { world: { objects }, target } = studio.snapshot();
    const active = target?.action === action;
    return (
        <div className="target">
            <button
                disabled={action.kind === 'Drive'}
                aria-expanded={active}
                onClick={() => studio.pickTarget(active ? undefined : action)}
            >
                Target · {targetLabel(action, objects)}
            </button>
            {active && (
                <>
                    <p>Tap a creation on the map or choose below.</p>
                    <button className="primary" onClick={() => change({ ...action, target: target.candidate })}>
                        Confirm · {targetLabel({ ...action, target: target.candidate }, objects)}
                    </button>
                    <div className="targets">
                        <input
                            aria-label="Find target"
                            placeholder="Find object"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                        />
                        <button
                            aria-pressed={target.candidate === SELF}
                            onClick={() => studio.pickTarget(action, SELF)}
                        >
                            Self
                        </button>
                        {objects.map((item, index) =>
                            item.id !== source.id && item.name.toLowerCase().includes(search.toLowerCase()) &&
                            (
                                <button
                                    key={item.id}
                                    aria-pressed={target.candidate === item.id}
                                    onClick={() => studio.pickTarget(action, item.id)}
                                >
                                    <Thumbnail item={item} />
                                    {item.name} · {index + 1}
                                </button>
                            )
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
export function Thumbnail({ item }: { item: WorldObject; }) {
    const { grid, palette } = item.sketch;
    const paths = new Map<number, string>();
    grid.forEach((ink, index) => {
        if (ink) {
            paths.set(ink, (paths.get(ink) ?? '') + 'M' + index % 64 + ' ' + Math.floor(index / 64) + 'h1v1h-1z');
        }
    });
    return (
        <svg width="32" height="32" viewBox="0 0 64 64" aria-hidden>
            {Array.from(paths, ([ink, d]) => <path key={ink} d={d} fill={palette[ink - 1].colour} />)}
        </svg>
    );
}
interface RuleRowProps {
    readonly focus: RuleFocus;
    readonly rule: ObjectRule;
    readonly update: (rule: ObjectRule | undefined) => void;
}
function nextAction(kind: string, target: string): RuleAction {
    switch (kind) {
        case 'Play sound':
            return { kind, target, sound: 'Bell' };
        case 'Drive':
            return { kind, target: SELF };
        case 'Flash lights':
            return { kind, target };
        default:
            return { kind: 'Toggle open', target };
    }
}
function RuleRow({ focus, rule, update }: RuleRowProps) {
    const objects = focus.studio.snapshot().world.objects;
    return (
        <fieldset>
            <div className="row">
                <label>
                    When{' '}
                    <select
                        value={rule.trigger}
                        onChange={(event) => {
                            const trigger = triggers.find((value) => value === event.target.value);
                            if (trigger) {
                                update({ ...rule, trigger });
                            }
                        }}
                    >
                        {triggers.map((value) => <option key={value}>{value}</option>)}
                    </select>
                </label>
                <button aria-label="Delete rule" onClick={() => update(undefined)}>
                    <Trash2 />
                </button>
            </div>
            <ActionList focus={focus} rule={rule} update={update} />{' '}
            <p>
                {rule.trigger} →{' '}
                {rule.actions.map((action) => action.kind + ' on ' + targetLabel(action, objects)).join(', then ')}
            </p>
            {rule.actions.length < 4 && (
                <button
                    onClick={() =>
                        update({
                            ...rule,
                            actions: rule.actions.toSpliced(
                                rule.actions.at(-1)?.kind === 'Drive' ? -1 : rule.actions.length,
                                0,
                                nextAction('Flash lights', SELF)
                            )
                        })}
                >
                    <Plus />Add action
                </button>
            )}
        </fieldset>
    );
}
export function RuleEditor(focus: RuleFocus) {
    const { studio, item } = focus;
    function append(rules: readonly ObjectRule[]) {
        studio.update({ ...item, rules: [...item.rules, ...rules] });
    }
    return (
        <section className="rules">
            <h3>Rules</h3>
            <div className="row">
                <button
                    onClick={() =>
                        append([{
                            id: crypto.randomUUID(),
                            trigger: 'Interact',
                            actions: [nextAction('Toggle open', SELF)]
                        }])}
                >
                    <Plus />Add rule
                </button>
                <button onClick={() => append(drivingPreset(() => crypto.randomUUID()))}>Drive preset</button>
            </div>
            {item.rules.map((rule) => (
                <RuleRow
                    key={rule.id}
                    focus={focus}
                    rule={rule}
                    update={(next) => {
                        studio.update({
                            ...item,
                            rules: next
                                ? item.rules.map((old) => old.id === next.id ? next : old)
                                : item.rules.filter((old) => old.id !== rule.id)
                        });
                    }}
                />
            ))}
        </section>
    );
}

function ActionList({ focus, rule, update }: RuleRowProps) {
    function change(index: number, action: RuleAction) {
        update({ ...rule, actions: rule.actions.map((old, i) => index === i ? action : old) });
    }
    function reorder(from: number, to: number) {
        const list = rule.actions.slice();
        list.splice(to, 0, ...list.splice(from, 1));
        update({ ...rule, actions: list });
    }
    return (
        <>
            {rule.actions.map((action, index) => (
                <div key={index} className="action">
                    <TargetPicker
                        focus={focus}
                        action={action}
                        change={(value) => change(index, value)}
                    />
                    <label>
                        Do{' '}
                        <select
                            value={action.kind}
                            onChange={(event) => change(index, nextAction(event.target.value, action.target))}
                        >
                            {actions.map((value) => <option key={value}>{value}</option>)}
                        </select>
                    </label>
                    <SoundChoice action={action} change={(value) => change(index, value)} />{' '}
                    {rule.actions.length > 1 && (
                        <div className="row">
                            <button aria-label="Earlier" disabled={!index} onClick={() => reorder(index, index - 1)}>
                                <ArrowUp />
                            </button>
                            <button
                                aria-label="Later"
                                disabled={index === rule.actions.length - 1}
                                onClick={() => reorder(index, index + 1)}
                            >
                                <ArrowDown />
                            </button>
                            <button
                                aria-label="Delete action"
                                onClick={() => update({ ...rule, actions: rule.actions.filter((_, i) => i !== index) })}
                            >
                                <Trash2 />
                            </button>
                        </div>
                    )}
                </div>
            ))}
        </>
    );
}
function SoundChoice({ action, change }: { action: RuleAction; change: (value: RuleAction) => void; }) {
    return (
        <>
            {action.kind === 'Play sound' && (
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
                        {sounds.map((value) => <option key={value}>{value}</option>)}
                    </select>
                </label>
            )}
        </>
    );
}
