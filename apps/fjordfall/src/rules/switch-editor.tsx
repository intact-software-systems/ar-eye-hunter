import { useState } from 'react';

import type { WorldObject } from '../world/fjord-world.ts';
import { arrivalTriggers, SELF } from './object-rule.ts';
import type { RuleAction } from './rule-actions.ts';
import { computeRuleCandidate } from './rule-draft.ts';
import type { RuleFocus } from './rule-editor.tsx';
import { targetLabel } from './rule-sentence.ts';

const switchTriggers = ['Interact', ...arrivalTriggers] as const;
const responses = ['Switch on', 'Stop animation', 'Toggle animation'] as const;

interface SwitchSettings {
    readonly trigger: typeof switchTriggers[number];
    readonly response: typeof responses[number];
}

export function manualClips(item: WorldObject) {
    return (item.parts ?? []).flatMap((part) =>
        part.clip && !part.hidden && part.ability === 'Manual'
            ? [{ id: part.id, label: part.name + ' · ' + part.clip.name }]
            : []
    );
}

function connections(source: WorldObject, objects: readonly WorldObject[], kind: SwitchSettings['response']) {
    const options = [];
    for (const item of [source, ...objects.filter((item) => item.id !== source.id)]) {
        const target = item === source ? SELF : item.id;
        const label = targetLabel(target, source, objects);
        for (const part of manualClips(item)) {
            const action: RuleAction = { kind, target, name: part.id };
            options.push({
                key: target + '/' + part.id,
                label: label + ' · ' + part.label,
                action
            });
        }
    }
    return options;
}

export function SwitchEditor({ studio, item, close }: RuleFocus & { readonly close: () => void; }) {
    const [settings, configure] = useState<SwitchSettings>({ trigger: 'Interact', response: 'Toggle animation' });
    const [source] = useState(item);
    const [id] = useState(() => studio.nextId());
    const [failure, report] = useState('');
    const [selected, select] = useState<string[]>([]);
    const { objects } = studio.snapshot().world;
    const options = connections(source, objects, settings.response);
    const actions = options.filter((option) => selected.includes(option.key)).map((option) => option.action);
    const candidate = computeRuleCandidate(
        { id, when: { trigger: settings.trigger }, condition: undefined, actions },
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
            <SwitchControls
                settings={settings}
                change={(next) => {
                    report('');
                    configure(next);
                }}
            />
            <ConnectedParts options={options} selected={selected} toggle={toggle} />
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

interface ControlsProps {
    readonly settings: SwitchSettings;
    readonly change: (settings: SwitchSettings) => void;
}

function SwitchControls({ settings, change }: ControlsProps) {
    const { trigger, response } = settings;
    return (
        <>
            <label>
                Switch trigger<select
                    value={trigger}
                    onChange={(event) => {
                        const next = switchTriggers.find((t) => t === event.target.value);
                        if (next) {
                            change({ trigger: next, response: next === 'Interact' ? 'Toggle animation' : 'Switch on' });
                        }
                    }}
                >
                    {switchTriggers.map((t) => <option key={t}>{t}</option>)}
                </select>
            </label>
            {trigger === 'Interact'
                ? <small>Interact to switch each connected part between motion and rest.</small>
                : (
                    <>
                        <label>
                            On arrival<select
                                value={response}
                                onChange={(event) => {
                                    const next = responses.find((kind) => kind === event.target.value);
                                    if (next) {
                                        change({ trigger, response: next });
                                    }
                                }}
                            >
                                <option>Switch on</option>
                                <option value="Stop animation">Switch off</option>
                                <option value="Toggle animation">Toggle</option>
                            </select>
                        </label>
                        <small>
                            Solo play · {trigger === 'Cargo arrives'
                                ? 'Release cargo onto the belt or against the gripper. Belts move Push or Lift cargo. Grippers need Lift.'
                                : 'Any solid drawing touching this one counts, including at the start.'}{' '}
                            {response === 'Switch on' && 'Running parts keep moving.'}
                        </small>
                    </>
                )}
        </>
    );
}

interface ConnectedPartsProps {
    readonly options: ReturnType<typeof connections>;
    readonly selected: readonly string[];
    readonly toggle: (key: string) => void;
}

function ConnectedParts({ options, selected, toggle }: ConnectedPartsProps) {
    return (
        <>
            {!options.length && <p>Fit a gripper, belt, hinge or motor in Animate, or set a clip to From a rule.</p>}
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
        </>
    );
}
