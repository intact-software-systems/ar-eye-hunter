import type { WorldObject } from '../world/fjord-world.ts';
import { requiredResidentSurface } from '../world/placement/resident-surface.ts';
import type { MovementPower } from './movement-power.ts';

export interface SwimReturn {
    readonly personality: string;
    readonly preview: () => void;
}

export interface SwitchChoice {
    readonly source: WorldObject;
    readonly power: MovementPower;
    readonly candidate: WorldObject;
}

interface ChangeMovementProps {
    readonly canUndoSwitch: boolean;
    readonly choice: SwitchChoice;
    readonly current: readonly string[];
    readonly back: () => void;
    readonly change: () => void;
    readonly swimReturn: SwimReturn | undefined;
}

export function ChangeMovement({ choice, current, back, change, swimReturn, canUndoSwitch }: ChangeMovementProps) {
    const returning = choice.power === 'Swim' && swimReturn;
    const { source, candidate } = choice;
    const speedChanges = source.speed !== candidate.speed;
    return (
        <div className="power-change" role="group" aria-label="Change movement">
            <span>
                {switchQuestion(choice, current)}
                {source.solid && !candidate.solid && ' Turns Solid off.'}
                {speedChanges && !returning && ' Sets speed to ' + candidate.speed + ' m/s.'}
                {canUndoSwitch && source.swim && ' Undo restores your swim while editing.'}
            </span>
            {returning && (
                <small>
                    Restore your {swimReturn.personality}{' '}
                    swim and home{speedChanges && ' at the previous speed'}. New swim settings start with{' '}
                    {candidate.swim?.personality}
                    {speedChanges && ' at ' + candidate.speed + ' m/s'}.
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
