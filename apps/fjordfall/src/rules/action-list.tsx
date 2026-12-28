import {
    ArrowDown,
    ArrowUp,
    Trash2
} from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    type ReactNode
} from 'react';

import { SELF } from './object-rule.ts';
import type { RuleAction } from './rule-actions.ts';
import type { RuleDraft } from './rule-draft.ts';
import type { RuleFormProps } from './rule-editor.tsx';
import { ActionFields } from './rule-fields.tsx';
import { TargetPicker } from './target-picker.tsx';
import { variableNames } from './variable-names.ts';

export interface BlockView {
    readonly labels: readonly string[];
    readonly expanded: number | undefined;
    readonly select: (index?: number) => void;
}

interface ActionOrderProps {
    readonly actions: RuleDraft['actions'];
    readonly index: number;
    readonly move: (from: number, to: number) => void;
    readonly remove: () => void;
}

export function Block({ view, index, children }: { view?: BlockView; index: number; children: ReactNode; }) {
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

export function ActionList(
    { studio, item, editing: { draft }, change, blocks }: RuleFormProps & { blocks?: BlockView; }
) {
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
                        <div className="action" role="group" aria-label={'Action ' + (index + 1)}>
                            <ActionFields
                                step={index + 1}
                                animated={animated}
                                parts={target?.parts}
                                names={target && (action?.kind === 'Set variable' || action?.kind === 'Add to variable')
                                    ? variableNames(target, objects)
                                    : []}
                                action={action}
                                change={replace}
                            />
                            {action && !action.target && (
                                <p className="target-hint">Choose a target for {action.kind}.</p>
                            )}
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
