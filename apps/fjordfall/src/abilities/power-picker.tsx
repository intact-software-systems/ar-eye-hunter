import { useContext, useState } from 'react';

import { TrayVisible } from '../controls/settings/advanced-tools.tsx';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { AbilityIcon } from './ability-icon.tsx';
import {
    currentMovements,
    movementPowers,
    proposePower,
    type MovementPower
} from './movement-power.ts';

import './power-picker.css';

interface PowerPickerProps {
    readonly world: FjordWorld;
    readonly item: WorldObject;
    readonly apply: (candidate: WorldObject) => void;
    readonly onEditSwim?: () => void;
}

interface SwitchChoice {
    readonly source: WorldObject;
    readonly power: MovementPower;
    readonly candidate: WorldObject;
}

export function PowerPicker(props: PowerPickerProps) {
    return useContext(TrayVisible) ? <MovementOptions {...props} /> : null;
}

export function MovementOptions({ world, item, apply, onEditSwim }: PowerPickerProps) {
    const current = currentMovements(item);
    const [choice, confirm] = useState<SwitchChoice>();
    const [returnFocus, focus] = useState<MovementPower>();
    const [issue, explain] = useState('');
    function choose(power: MovementPower) {
        if (power === 'Swim' && item.swim) {
            onEditSwim?.();
            return;
        }
        const candidate = proposePower(world, item, power);
        explain(typeof candidate === 'string' ? candidate : '');
        if (typeof candidate === 'string' || candidate === item) {
            return;
        }
        if (current.includes('Stay')) {
            apply(candidate);
            return;
        }
        focus(undefined);
        confirm({ source: item, power, candidate });
    }
    if (choice?.source === item) {
        return (
            <div className="power-change" role="group" aria-label="Change movement">
                <span>{switchQuestion(choice, current)}</span>
                <button
                    data-creation-back="step"
                    autoFocus
                    onClick={() => {
                        focus(choice.power);
                        confirm(undefined);
                    }}
                >
                    Back
                </button>
                <button
                    className="primary"
                    onClick={() => {
                        confirm(undefined);
                        apply(choice.candidate);
                    }}
                >
                    Switch to {choice.power}
                </button>
            </div>
        );
    }
    return (
        <div className="power-picker" role="group" aria-label="Movement">
            {current.some((name) => !movementPowers.some((power) => power === name)) && (
                <small>Now · {current.join(' and ')}</small>
            )}
            {movementPowers.map((power) => (
                <button
                    key={power}
                    autoFocus={returnFocus === power}
                    aria-pressed={current.includes(power)}
                    onClick={() => choose(power)}
                >
                    <AbilityIcon name={power} />
                    {power}
                </button>
            ))}
            {issue && <small role="alert">{issue}</small>}
        </div>
    );
}

function switchQuestion({ source, candidate, power }: SwitchChoice, current: readonly string[]) {
    const previous = current.filter((name) => name !== 'Drive rule');
    const question = previous.length
        ? 'Replace ' + previous.join(' and ') + ' with ' + power + '?'
        : 'Add ' + power + '?';
    const { abilities, behavior, swim, travelDesign } = source;
    const lost: string[] = [];
    if (abilities?.route.length && !candidate.abilities?.route.length) {
        lost.push('movement path');
    }
    if (abilities?.rideable) {
        lost.push('rider setting');
    }
    if (abilities?.moveNearby) {
        lost.push('nearby trigger');
    }
    if (behavior) {
        lost.push(behavior.kind + ' settings');
        if (behavior.route.length) {
            lost.push('patrol path');
        }
    }
    if (swim) {
        if (swim.route.length) {
            lost.push('swim path');
        }
        lost.push(swim.personality + ' personality');
        if (swim.schedule) {
            lost.push('rest schedule');
        }
        if (swim.homeDepth !== undefined) {
            lost.push('home depth');
        }
        if (swim.mode === 'Stay nearby') {
            lost.push('nearby range');
        }
    }
    if (travelDesign?.wheels && !candidate.travelDesign?.wheels) {
        lost.push('wheels');
    }
    if (travelDesign?.gait && !candidate.travelDesign?.gait) {
        lost.push('legs');
    }
    const removed = lost.length ? ' Removes ' + lost.join(', ') + '.' : '';
    const kept = current.includes('Drive rule') ? ' The Drive rule stays.' : '';
    return question + removed + kept;
}

interface PowersButtonProps {
    readonly item: WorldObject;
    readonly disabled: boolean;
    readonly open: () => void;
}

export function PowersButton({ item, disabled, open }: PowersButtonProps) {
    const movement = currentMovements(item).join(' + ');
    return (
        <button
            className="current-powers"
            aria-label="Powers"
            aria-description={movement}
            disabled={disabled}
            onClick={open}
        >
            Powers
            <span>{movement}</span>
        </button>
    );
}
