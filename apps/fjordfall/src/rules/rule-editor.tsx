import {
    ArrowDown,
    ArrowUp,
    Check,
    Plus,
    Trash2
} from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import { AREA, computeVolume } from '../drawing/extrusion.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { removeRule, ruleCount } from './linked-rules.ts';
import {
    isAnimationAction,
    SELF,
    type ObjectRule,
    type RuleAction
} from './object-rule.ts';
import {
    blockLabels,
    computeRuleCandidate,
    copyRuleDraft,
    createRuleDraft,
    targetLabel,
    toRuleSentence,
    variableNames,
    type RuleDraft
} from './rule-draft.ts';
import {
    ActionFields,
    ConditionFields,
    TriggerFields
} from './rule-fields.tsx';
import { SwitchEditor } from './switch-editor.tsx';
import './logic-blocks.css';

export interface RuleFocus {
    readonly studio: Studio;
    readonly item: WorldObject;
}

interface Editing {
    readonly draft: RuleDraft;
    readonly source: WorldObject;
    readonly preview?: WorldObject;
}

interface RuleFormProps extends RuleFocus {
    readonly editing: Editing;
    readonly preview: (candidate: WorldObject) => void;
    readonly close: () => void;
    readonly change: (draft: RuleDraft) => void;
}

interface TargetPickerProps extends RuleFocus {
    readonly action: RuleAction;
    readonly change: (action: RuleAction) => void;
}

export function RuleEditor({ studio, item }: RuleFocus) {
    const [editing, edit] = useState<Editing>();
    const [picker, showPicker] = useState<'open' | 'return' | 'switch'>();
    const { objects } = studio.snapshot().world;
    function close() {
        studio.pickTarget();
        edit(undefined);
    }
    if (editing?.preview === item) {
        edit(undefined);
    }
    if (editing) {
        return (
            <RuleForm
                studio={studio}
                item={item}
                editing={editing}
                preview={(candidate) => {
                    edit({ ...editing, preview: candidate });
                    studio.tryObject(candidate, 'rule');
                }}
                close={close}
                change={(draft) => {
                    studio.pickTarget();
                    edit({ ...editing, draft });
                }}
            />
        );
    }
    if (picker === 'switch') {
        return <SwitchEditor studio={studio} item={item} close={() => showPicker(undefined)} />;
    }
    if (picker === 'open') {
        return (
            <ReuseRule
                objects={objects}
                close={() => showPicker('return')}
                choose={(source, rule) => {
                    showPicker('return');
                    edit({ draft: copyRuleDraft({ source, rule, id: studio.nextId() }), source: item });
                }}
            />
        );
    }
    return <RuleList studio={studio} item={item} edit={edit} returning={picker === 'return'} showPicker={showPicker} />;
}
interface RuleListProps extends RuleFocus {
    readonly edit: (editing: Editing) => void;
    readonly returning: boolean;
    readonly showPicker: (choice: 'open' | 'switch') => void;
}
function RuleList({ studio, item, edit, returning, showPicker }: RuleListProps) {
    const { objects } = studio.snapshot().world;
    return (
        <section className="rules">
            <button disabled={ruleCount(item) >= 8} onClick={() => showPicker('switch')}>Add switch</button>
            <button
                disabled={ruleCount(item) >= 8}
                onClick={() => edit({ draft: createRuleDraft(studio.nextId()), source: item })}
            >
                <Plus />Add rule
            </button>
            {ruleCount(item) >= 8 && <p>Remove a rule to add another.</p>}
            {objects.some((other) => other.rules.length) && (
                <button
                    disabled={ruleCount(item) >= 8}
                    autoFocus={returning}
                    onClick={() => showPicker('open')}
                >
                    Reuse rule
                </button>
            )}
            {item.rules.map((rule) => (
                <fieldset key={rule.id}>
                    <p className="sentence">{toRuleSentence(rule, item, objects)}</p>
                    <div className="row">
                        <button onClick={() => edit({ draft: createRuleDraft(rule), source: item })}>
                            Edit rule
                        </button>
                        <button onClick={() => studio.update(removeRule(item, rule.id))}>
                            <Trash2 />Delete rule
                        </button>
                    </div>
                </fieldset>
            ))}
        </section>
    );
}

interface ReuseProps {
    readonly objects: readonly WorldObject[];
    readonly close: () => void;
    readonly choose: (source: WorldObject, rule: ObjectRule) => void;
}

function ReuseRule({ objects, close, choose }: ReuseProps) {
    const sources = objects.filter((item) => item.rules.length);
    const [id, select] = useState(sources[0]?.id);
    const source = sources.find((item) => item.id === id);
    return (
        <section
            className="rules"
            onKeyDown={(event) => {
                if (event.key === 'Escape') {
                    event.stopPropagation();
                    close();
                }
            }}
        >
            <h3>Reuse rule</h3>
            <p>Take a copy. Choose linked objects and animated parts again before saving.</p>
            <label>
                Copy from
                <select autoFocus value={source?.id ?? ''} onChange={(event) => select(event.target.value)}>
                    {!source && <option value="">Choose a creation</option>}
                    {sources.map((item) => (
                        <option key={item.id} value={item.id}>{targetLabel(item.id, item, objects)}</option>
                    ))}
                </select>
            </label>
            {source?.rules.map((rule) => (
                <fieldset key={rule.id}>
                    <p className="sentence">{toRuleSentence(rule, source, objects)}</p>
                    <button onClick={() => choose(source, rule)}>Use this rule</button>
                </fieldset>
            ))}
            <button onClick={close}>Cancel</button>
        </section>
    );
}

function RuleForm(props: RuleFormProps) {
    const { studio, item, editing, close } = props;
    const { draft } = editing;
    const { target, world } = studio.snapshot();
    const [layout, setLayout] = useState<'form' | 'blocks'>('form');
    const [expanded, expand] = useState<number>();
    const blocks = layout === 'blocks'
        ? {
            labels: blockLabels(draft, item, world.objects),
            expanded,
            select: (index?: number) => {
                studio.pickTarget();
                expand(index);
            }
        }
        : undefined;
    return (
        <section
            className="rules"
            onKeyDown={(event) => {
                if (event.key === 'Escape') {
                    event.stopPropagation();
                    if (target) {
                        studio.pickTarget();
                    }
                    else {
                        close();
                    }
                }
            }}
        >
            <h3>Rule for {item.name}</h3>
            <div className="row">
                <button disabled={!!target} aria-pressed={!blocks} onClick={() => setLayout('form')}>Form</button>
                <button
                    disabled={!!target}
                    aria-pressed={!!blocks}
                    onClick={() => {
                        setLayout('blocks');
                        expand(undefined);
                    }}
                >
                    Logic blocks
                </button>
            </div>
            <RuleFields {...props} blocks={blocks} />
            <RuleReview {...props} />
        </section>
    );
}

function RuleReview(props: RuleFormProps) {
    const { studio, item, editing: { draft, source }, close } = props;
    const { target, world } = studio.snapshot();
    const { item: candidate, issue } = computeRuleCandidate(draft, item, world.objects);
    const rule = candidate?.rules.find((entry) => entry.id === draft.id);
    const message = source !== item
        ? 'This creation changed. Cancel and try again.'
        : target
        ? 'Confirm your target.'
        : issue;

    return (
        <>
            <p aria-live="polite" className="sentence">
                {message || (rule && toRuleSentence(rule, item, world.objects))}
            </p>
            <div className="rule-controls row">
                <button onClick={close}>Cancel</button>
                <button disabled={!!message} onClick={() => candidate && props.preview(candidate)}>
                    Try rule
                </button>
                <button
                    className="primary"
                    disabled={!!message}
                    onClick={() => {
                        if (candidate && studio.update(candidate)) {
                            close();
                        }
                    }}
                >
                    <Check />Save rule
                </button>
            </div>
        </>
    );
}

function RuleFields(props: RuleFormProps & { readonly blocks?: BlockView; }) {
    const { item, editing: { draft }, studio, change, blocks } = props;
    const { world } = studio.snapshot();
    return (
        <fieldset
            className={blocks ? 'logic-stack' : undefined}
            aria-label={blocks ? 'Logic blocks' : 'Rule fields'}
        >
            <Block view={blocks} index={0}>
                <TriggerFields draft={draft} change={change} />
            </Block>
            <Block view={blocks} index={1}>
                <ConditionFields
                    draft={draft}
                    change={change}
                    names={draft.condition && 'amount' in draft.condition ? variableNames(item, world.objects) : []}
                />
            </Block>
            <ActionList {...props} blocks={blocks} />
            {draft.actions.length < 4 && (
                <button
                    onClick={() => {
                        blocks?.select(draft.actions.length + 2);
                        change({ ...draft, actions: [...draft.actions, undefined] });
                    }}
                >
                    <Plus />
                    {blocks ? 'Add action block' : 'Add another action'}
                </button>
            )}
        </fieldset>
    );
}

interface BlockView {
    readonly labels: readonly string[];
    readonly expanded: number | undefined;
    readonly select: (index?: number) => void;
}

function Block({ view, index, children }: { view?: BlockView; index: number; children: ReactNode; }) {
    const header = useRef<HTMLButtonElement>(null);
    const open = view?.expanded === index;
    useLayoutEffect(() => {
        if (open && index >= 2) {
            header.current?.focus();
            header.current?.scrollIntoView({ block: 'nearest' });
        }
    }, [open, index, view?.labels.length]);
    if (!view) {
        return <>{children}</>;
    }
    return (
        <div className="logic-block">
            <button
                ref={header}
                aria-expanded={open}
                onClick={() => view.select(open ? undefined : index)}
            >
                {view.labels[index]}
                <span aria-hidden>{open ? '−' : '+'}</span>
            </button>
            {open && <div className="logic-fields">{children}</div>}
        </div>
    );
}

function ActionList({ studio, item, editing: { draft }, change, blocks }: RuleFormProps & { blocks?: BlockView; }) {
    const actions = draft.actions;
    const { objects } = studio.snapshot().world;
    const animated = !!item.parts?.some((part) => part.clip) ||
        objects.some((other) => other.parts?.some((p) => p.clip));
    function move(from: number, to: number) {
        const reordered = actions.slice();
        reordered.splice(to, 0, ...reordered.splice(from, 1));
        blocks?.select(to + 2);
        change({ ...draft, actions: reordered });
    }
    return (
        <>
            {actions.map((action, index) => {
                const target = action?.target === SELF ? item : objects.find((other) => other.id === action?.target);
                function replace(next: RuleAction | undefined) {
                    change({ ...draft, actions: actions.toSpliced(index, 1, next) });
                }
                return (
                    <Block key={index} view={blocks} index={index + 2}>
                        <div className="action">
                            <ActionFields
                                animated={animated}
                                parts={target?.parts}
                                names={target && (action?.kind === 'Set variable' || action?.kind === 'Add to variable')
                                    ? variableNames(target, objects)
                                    : []}
                                action={action}
                                change={replace}
                            />
                            {action && !['Drive', 'Wait', 'Give item', 'Join team'].includes(action.kind) &&
                                <TargetPicker studio={studio} item={item} action={action} change={replace} />}
                            <ActionOrder
                                actions={actions}
                                index={index}
                                move={move}
                                remove={() => {
                                    blocks?.select(Math.min(index, actions.length - 2) + 2);
                                    change({ ...draft, actions: actions.toSpliced(index, 1) });
                                }}
                            />
                        </div>
                    </Block>
                );
            })}
        </>
    );
}

interface ActionOrderProps {
    readonly actions: RuleDraft['actions'];
    readonly index: number;
    readonly move: (from: number, to: number) => void;
    readonly remove: () => void;
}
function ActionOrder({ actions, index, move, remove }: ActionOrderProps) {
    if (actions.length < 2) {
        return null;
    }
    return (
        <div className="row">
            <button
                aria-label="Earlier"
                disabled={!index}
                onClick={() => move(index, index - 1)}
            >
                <ArrowUp />
            </button>
            <button
                aria-label="Later"
                disabled={index === actions.length - 1}
                onClick={() => move(index, index + 1)}
            >
                <ArrowDown />
            </button>
            <button
                aria-label="Delete action"
                onClick={remove}
            >
                <Trash2 />
            </button>
        </div>
    );
}

function TargetPicker({ studio, item, action, change }: TargetPickerProps) {
    const [search, setSearch] = useState('');
    const { world: { objects }, target } = studio.snapshot();
    const active = target?.action === action;
    const selected = target?.candidate === SELF ? item : objects.find((object) => object.id === target?.candidate);
    return (
        <div className="target">
            <button aria-expanded={active} onClick={() => studio.pickTarget(active ? undefined : action)}>
                {action.target ? 'Which object · ' + targetLabel(action.target, item, objects) : 'Choose target'}
            </button>
            {active && (
                <>
                    <p>Tap a creation on the map or choose below.</p>
                    <button
                        className="primary"
                        disabled={!selected}
                        onClick={() =>
                            change(
                                isAnimationAction(action) && action.target !== target.candidate
                                    ? { ...action, target: target.candidate, name: '' }
                                    : { ...action, target: target.candidate }
                            )}
                    >
                        Confirm · {targetLabel(target.candidate, item, objects)}
                    </button>
                    <div className="targets">
                        <input
                            autoFocus
                            aria-label="Find target"
                            placeholder="Find object"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                        />
                        {objects.filter((object) => object.name.toLowerCase().includes(search.toLowerCase())).map(
                            (object) => {
                                const id = object.id === item.id ? SELF : object.id;
                                return (
                                    <button
                                        key={id}
                                        aria-pressed={object === selected}
                                        onClick={() => studio.pickTarget(action, id)}
                                    >
                                        <Thumbnail item={object} />
                                        {targetLabel(id, item, objects)}
                                        {object === selected && <Check />}
                                    </button>
                                );
                            }
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
export function Thumbnail({ item }: { item: WorldObject; }) {
    const { palette } = item.sketch;
    const grid = new Uint8Array(AREA);
    const { cells } = computeVolume(item.sketch);
    for (const part of item.parts ?? []) {
        if (part.hidden) {
            for (const block of part.blocks) {
                cells[block] = 0;
            }
        }
    }
    for (let i = 0; i < cells.length; i++) {
        if (cells[i]) {
            grid[i % AREA] = cells[i];
        }
    }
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
