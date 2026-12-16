import { useState } from 'react';

import type { WorldObject } from '../world/fjord-world.ts';
import { SELF, type RuleAction } from './object-rule.ts';
import { computeRuleCandidate, targetLabel } from './rule-draft.ts';
import type { RuleFocus } from './rule-editor.tsx';

function connections(source: WorldObject, objects: readonly WorldObject[]) {
    const options = [];
    for (const item of [source, ...objects.filter((item) => item.id !== source.id)]) {
        const target = item === source ? SELF : item.id;
        const label = targetLabel(target, source, objects);
        for (const part of item.parts ?? []) {
            if (!part.clip || part.hidden || part.ability !== 'Manual') {
                continue;
            }
            const action: RuleAction = { kind: 'Toggle animation', target, name: part.id };
            options.push({
                key: target + '/' + part.id,
                label: label + ' · ' + part.name + ' · ' + part.clip.name,
                action
            });
        }
    }
    return options;
}

export function SwitchEditor({ studio, item, close }: RuleFocus & { readonly close: () => void; }) {
    const [source] = useState(item);
    const [id] = useState(() => studio.nextId());
    const [failure, report] = useState('');
    const [selected, select] = useState<string[]>([]);
    const { objects } = studio.snapshot().world;
    const options = connections(source, objects);
    const actions = options.filter((option) => selected.includes(option.key)).map((option) => option.action);
    const candidate = computeRuleCandidate(
        { id, when: { trigger: 'Interact' }, condition: undefined, actions },
        source,
        objects
    );
    const changed = source !== item || actions.length !== selected.length;
    const issue = changed ? 'Drawing changed. Reopen the switch.' : candidate.issue;
    function save() {
        if (issue || !candidate.item || studio.selection !== source) {
            return;
        }
        if (studio.update(candidate.item)) {
            close();
        }
        else {
            report(studio.snapshot().notice || 'Could not connect the switch.');
        }
    }
    function toggle(key: string) {
        report('');
        select(selected.includes(key) ? selected.filter((other) => other !== key) : [...selected, key]);
    }
    return (
        <fieldset className="switch-editor">
            <legend>Switch on {source.name}</legend>
            <small>Interact to switch each connected part between motion and rest.</small>
            {!options.length && <p>Fit a hinge or motor in Animate, or set a clip to From a rule.</p>}
            {options.map(({ key, label }) => {
                const checked = selected.includes(key);
                return (
                    <label key={key}>
                        <input
                            type="checkbox"
                            checked={checked}
                            disabled={!checked && selected.length >= 4}
                            onChange={() => toggle(key)}
                        />
                        {label}
                    </label>
                );
            })}
            <small aria-live="polite">
                {failure || (selected.length && issue ? issue : selected.length + ' of 4 connected')}
            </small>
            <div className="row">
                <button onClick={close}>Cancel</button>
                <button className="primary" disabled={!!issue || !actions.length} onClick={save}>Connect switch</button>
            </div>
        </fieldset>
    );
}
