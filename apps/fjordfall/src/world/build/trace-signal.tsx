import { useState } from 'react';

import { SELF, type ObjectRule } from '../../rules/object-rule.ts';
import { computeRuleCandidate, createRuleDraft } from '../../rules/rule-draft.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import { targetLabel, toRuleSentence } from '../../rules/rule-sentence.ts';
import { manualClips } from '../../rules/switch-editor.tsx';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { WorldObject } from '../fjord-world.ts';

// Target picking keeps the draft action by identity while the player taps the scene.
export const signalPick = { kind: 'Flash lights', target: '' } as const;

interface Signal {
    readonly id: string;
    readonly target: string;
    readonly part: string;
}

export function signalRule(source: WorldObject, objects: readonly WorldObject[], { id, target, part }: Signal) {
    const receiver = objects.find((item) => item.id === target && item.id !== source.id);
    if (!receiver) {
        return { issue: 'Choose a different drawing.', item: undefined };
    }
    if (part && !manualClips(receiver).some((clip) => clip.id === part)) {
        return { issue: 'Choose a visible clip set to From a rule.', item: undefined };
    }
    const repeated = !part && source.rules.some((rule) =>
        rule.trigger === 'Interact' && !rule.condition &&
        rule.actions.some((action) => action.kind === 'Flash lights' && action.target === target)
    );
    if (repeated) {
        return { issue: 'This drawing already sends that flash.', item: undefined };
    }
    const rule: ObjectRule = {
        id,
        trigger: 'Interact',
        actions: [part ? { kind: 'Toggle animation', target, name: part } : { ...signalPick, target }]
    };
    return computeRuleCandidate(createRuleDraft(rule), source, objects);
}

interface TraceProps extends RuleFocus {
    readonly objects: readonly WorldObject[];
    readonly candidate: string;
}

export function TraceSignal(props: TraceProps) {
    const { studio, item, objects, candidate } = props;
    const receiver = objects.find((object) => object.id === candidate);
    return (
        <div className="build-body">
            <strong>Trace signal · {targetLabel(SELF, item, objects)}</strong>
            {receiver ? <SignalPreview key={receiver.id} {...props} receiver={receiver} /> : (
                <>
                    <small>
                        {candidate === SELF
                            ? 'Choose a different drawing.'
                            : 'Tap another drawing on the map or choose below.'}
                    </small>
                    <button onClick={() => studio.pickTarget()}>Cancel</button>
                    <div className="targets">
                        {objects.filter((object) => object.id !== item.id).map((object) => (
                            <button
                                key={object.id}
                                onClick={() => studio.pickTarget(signalPick, object.id)}
                            >
                                <Thumbnail item={object} fit />Signal to {targetLabel(object.id, item, objects)}
                            </button>
                        ))}
                    </div>
                </>
            )}
        </div>
    );
}

function SignalPreview({ studio, item, objects, receiver }: TraceProps & { readonly receiver: WorldObject; }) {
    const [id] = useState(() => studio.nextId());
    const [part, choose] = useState('');
    const clips = manualClips(receiver);
    const { item: candidate, issue } = signalRule(item, objects, { id, target: receiver.id, part });
    const rule = candidate?.rules.find((entry) => entry.id === id);
    return (
        <>
            <label>
                Signal response
                <select value={part} onChange={(event) => choose(event.target.value)}>
                    <option value="">Flash lights</option>
                    {clips.map((clip) => <option key={clip.id} value={clip.id}>Toggle · {clip.label}</option>)}
                </select>
            </label>
            <small aria-live="polite">
                {issue || (rule && toRuleSentence(rule, item, objects))}
            </small>
            <div className="row">
                <button onClick={() => studio.pickTarget()}>Cancel</button>
                <button
                    className="primary"
                    disabled={!candidate}
                    onClick={() => {
                        if (candidate && studio.selection === item && studio.snapshot().world.objects === objects) {
                            studio.update(candidate);
                        }
                    }}
                >
                    Connect signal
                </button>
            </div>
            <button onClick={() => studio.pickTarget(signalPick)}>Change target</button>
            {!clips.length && <small>For movement, set an animation on the other drawing to From a rule.</small>}
        </>
    );
}
