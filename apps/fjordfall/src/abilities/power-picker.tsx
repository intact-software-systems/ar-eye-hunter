import { useContext, useState } from 'react';

import { TrayVisible } from '../controls/settings/advanced-tools.tsx';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { requiredResidentSurface } from '../world/placement/resident-surface.ts';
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
    readonly canUndoSwitch?: boolean;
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
            canUndoSwitch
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

export function MovementOptions({ world, item, apply, onEditSwim, swimReturn, canUndoSwitch }: MovementOptionsProps) {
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
        return (
            <ChangeMovement
                choice={choice}
                current={current}
                back={back}
                change={change}
                swimReturn={swimReturn}
                canUndoSwitch={canUndoSwitch}
            />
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
            {current.includes('Stay') && !issue && (
                <small className="power-hint">
                    Walk, Crawl and Drive need land. Swim and Float need water. Fly includes wings. Size stays the same.
                </small>
            )}
            {issue && <small role="alert">{issue}</small>}
        </div>
    );
}

interface ChangeMovementProps {
    readonly canUndoSwitch?: boolean;
    readonly choice: SwitchChoice;
    readonly current: readonly string[];
    readonly back: () => void;
    readonly change: () => void;
    readonly swimReturn: SwimReturn | undefined;
}

function ChangeMovement({ choice, current, back, change, swimReturn, canUndoSwitch }: ChangeMovementProps) {
    const returning = choice.power === 'Swim' && swimReturn;
    return (
        <div className="power-change" role="group" aria-label="Change movement">
            <span>
                {switchQuestion(choice, current)}
                {canUndoSwitch && choice.source.swim && ' Undo restores your swim while editing.'}
            </span>
            {returning && (
                <small>
                    Restore your {swimReturn.personality} swim and home or start fresh
                    {choice.candidate.swim?.personality !== swimReturn.personality &&
                        ' with ' + choice.candidate.swim?.personality}.
                </small>
            )}
            <button data-creation-back="step" autoFocus onClick={back}>Cancel switch</button>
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
    const surface = requiredResidentSurface(source, candidate);
    const terrain = surface === 'Land'
        ? ' ' + power + ' needs land or a road. Size stays the same.'
        : surface === 'Water'
        ? ' ' + power + ' needs open water. Size stays the same.'
        : '';
    const lost = removedSettings(source, candidate);
    const added: string[] = [];
    const kept: string[] = [];
    for (const part of ['wings', 'wheels', 'gait'] as const) {
        const name = part === 'gait' ? 'legs' : part;
        if (candidate.travelDesign?.[part]) {
            const parts = source.travelDesign?.[part] ? kept : added;
            parts.push(name);
        }
        else if (source.travelDesign?.[part]) {
            lost.push(name);
        }
    }
    if (current.includes('Drive rule')) {
        kept.push('the Drive rule');
    }
    const additions = added.length ? ' Adds ' + added.join(' and ') + '.' : '';
    const retained = kept.length ? ' Keeps ' + kept.join(' and ') + '.' : '';
    const removed = lost.length ? ' Removes ' + lost.join(', ') + '.' : '';
    return question + terrain + additions + retained + removed;
}

function removedSettings({ abilities, behavior, swim }: WorldObject, candidate: WorldObject) {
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
    }
    if (behavior?.route.length) {
        lost.push('patrol path');
    }
    if (swim?.route.length) {
        lost.push('swim path');
    }
    if (swim) {
        lost.push(swim.personality + ' swim personality');
    }
    if (swim?.schedule) {
        lost.push('rest schedule');
    }
    if (swim?.homeDepth !== undefined) {
        lost.push('home depth');
    }
    if (swim?.mode === 'Stay nearby') {
        lost.push('nearby range');
    }
    return lost;
}

interface PowersButtonProps {
    readonly suggestMotion?: boolean;
    readonly item: WorldObject;
    readonly disabled: boolean;
    readonly open: () => void;
}

export function PowersButton({ item, disabled, open, suggestMotion }: PowersButtonProps) {
    const movement = currentMovements(item).join(' + ');
    return (
        <button
            className={suggestMotion ? 'current-powers primary' : 'current-powers'}
            aria-label="Powers"
            aria-description={movement}
            disabled={disabled}
            onClick={open}
        >
            Powers
            <span>{suggestMotion ? 'To steer' : movement}</span>
        </button>
    );
}
