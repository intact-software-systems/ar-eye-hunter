import { useContext, useState } from 'react';

import { TrayVisible } from '../controls/settings/advanced-tools.tsx';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { AbilityIcon } from './ability-icon.tsx';
import {
    currentMovements,
    movementPowers,
    proposePower,
    type MovementPower
} from './movement-power.ts';

import './power-picker.css';

interface PowerPickerProps {
    readonly studio: Studio;
    readonly item: WorldObject;
    readonly onEditSwim: () => void;
}

interface SwimReturn {
    readonly personality: string;
    readonly preview: () => void;
}

interface MovementOptionsProps {
    readonly swimReturn?: SwimReturn;
    readonly world: FjordWorld;
    readonly item: WorldObject;
    readonly apply: (candidate: WorldObject) => void;
    readonly onEditSwim: () => void;
}

interface SwitchChoice {
    readonly source: WorldObject;
    readonly power: MovementPower;
    readonly candidate: WorldObject;
}

export function PowerPicker({ studio, item, onEditSwim }: PowerPickerProps) {
    if (!useContext(TrayVisible)) {
        return null;
    }
    const previous = studio.previousSwimmer;
    return (
        <MovementOptions
            world={studio.snapshot().world}
            item={item}
            apply={studio.update}
            onEditSwim={onEditSwim}
            swimReturn={previous?.swim
                ? {
                    personality: previous.swim.personality,
                    preview: () => studio.previewSwimReturn(item, previous)
                }
                : undefined}
        />
    );
}

export function MovementOptions({ world, item, apply, onEditSwim, swimReturn }: MovementOptionsProps) {
    const current = currentMovements(item);
    const [choice, confirm] = useState<SwitchChoice>();
    const [returnFocus, focus] = useState<MovementPower>();
    const [issue, explain] = useState('');
    function choose(power: MovementPower) {
        if (power === 'Swim' && item.swim) {
            onEditSwim();
            return;
        }
        const candidate = proposePower(world, item, power);
        explain(typeof candidate === 'string' ? candidate : '');
        if (typeof candidate === 'string' || candidate === item) {
            return;
        }
        if (current.includes('Stay') && !(power === 'Swim' && swimReturn)) {
            apply(candidate);
            return;
        }
        focus(undefined);
        confirm({ source: item, power, candidate });
    }
    if (choice?.source === item) {
        const back = () => {
            focus(choice.power);
            confirm(undefined);
        };
        const change = () => {
            confirm(undefined);
            apply(choice.candidate);
        };
        return <ChangeMovement choice={choice} current={current} back={back} change={change} swimReturn={swimReturn} />;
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

interface ChangeMovementProps {
    readonly choice: SwitchChoice;
    readonly current: readonly string[];
    readonly back: () => void;
    readonly change: () => void;
    readonly swimReturn: SwimReturn | undefined;
}

function ChangeMovement({ choice, current, back, change, swimReturn }: ChangeMovementProps) {
    const returning = choice.power === 'Swim' && swimReturn;
    return (
        <div className="power-change" role="group" aria-label="Change movement">
            <span>{switchQuestion(choice, current)}</span>
            {returning && (
                <small>
                    {choice.candidate.travelDesign?.gait && 'Legs stay. '}
                    Restore your {swimReturn.personality} swim or choose new water.
                </small>
            )}
            <button data-creation-back="step" autoFocus onClick={back}>Back</button>
            {returning
                ? (
                    <>
                        <button className="primary" onClick={swimReturn.preview}>Preview previous home</button>
                        <button onClick={change}>New swim settings</button>
                    </>
                )
                : <button className="primary" onClick={change}>Switch to {choice.power}</button>}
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
    const still = movement === 'Stay';
    return (
        <button
            className="current-powers"
            aria-label="Powers"
            aria-description={still ? 'Stay. Choose Fly, Walk or other powers.' : movement}
            disabled={disabled}
            onClick={open}
        >
            Powers
            <span>{still ? 'Stay → Fly…' : movement}</span>
        </button>
    );
}
