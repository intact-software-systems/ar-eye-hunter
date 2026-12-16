import { Check, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { ActionList, Block, type BlockView } from './action-list.tsx';
import { blockLabels } from './block-labels.ts';
import { removeRule, ruleCount } from './linked-rules.ts';
import type { ObjectRule } from './object-rule.ts';
import { computeRuleCandidate, copyRuleDraft, createRuleDraft, type RuleDraft } from './rule-draft.ts';
import { ConditionFields, TriggerFields } from './rule-fields.tsx';
import { targetLabel, toRuleSentence } from './rule-sentence.ts';
import { SwitchEditor } from './switch-editor.tsx';
import { variableNames } from './variable-names.ts';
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

export interface RuleFormProps extends RuleFocus {
    readonly editing: Editing;
    readonly preview: (candidate: WorldObject) => void;
    readonly close: () => void;
    readonly change: (draft: RuleDraft) => void;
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
