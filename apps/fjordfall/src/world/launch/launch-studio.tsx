import { useState } from 'react';
import type { CompanionMovement } from '../../play/travelling-companion.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { starterTerrain } from '../../terrain/starter-terrain.ts';
import { WorldChoices } from '../../terrain/world-choices.tsx';
import { createWorld, projectName, type WorldObject } from '../fjord-world.ts';
import { type Destination } from '../release-creation.ts';
import {
    launches,
    launchTypes,
    prepareLaunch,
    type Launch,
    type LaunchKind,
    type LaunchSearch
} from '../release/launch.ts';
import type { Studio } from '../studio.ts';
import { LaunchHeader } from './launch-header.tsx';
import { LaunchPlacement } from './launch-placement.tsx';
import { MovementPicker } from './movement-picker.tsx';

import './launch-studio.css';

export interface LaunchStudioProps {
    readonly travel?: { readonly model: WorldObject; readonly kind: 'Bird' | 'Vehicle' | 'Companion'; };
    readonly source: WorldObject;
    readonly studio: Studio;
    readonly back: () => void;
    readonly cancel: () => void;
}

export interface LaunchChoice {
    readonly companion: CompanionMovement | undefined;
    readonly model: WorldObject;
    readonly source: WorldObject;
    readonly destination: Destination;
    readonly initial: LaunchSearch | Launch;
}

function suggestedMovement(source: WorldObject): CompanionMovement {
    if (source.swim) {
        return 'Swim';
    }
    return source.abilities?.enabled.includes('Fly') || source.travelDesign?.wings ? 'Fly' : 'Ground';
}

function launchHint(kind: LaunchKind | undefined, model: WorldObject, companion: CompanionMovement | undefined) {
    if (companion === 'Swim') {
        return 'Choose a home near open water. Try Archipelago. Your companion waits until you reach water.';
    }
    if (companion) {
        return 'Choose how your companion follows you. The original keeps its rules.';
    }
    if (kind === 'Vehicle' && model.travelDesign?.gait) {
        return model.travelDesign.gait.kind;
    }
    return kind ?? 'Choose how to enter the world with a copy.';
}

interface PlacementInput {
    readonly studio: Studio;
    readonly kind: LaunchKind | undefined;
    readonly source: WorldObject;
    readonly model: WorldObject;
    readonly companion: CompanionMovement | undefined;
}

function useLaunchPlacement({ studio, kind, source, model, companion }: PlacementInput) {
    const [choice, setChoice] = useState<LaunchChoice>();
    const [error, report] = useState('');
    const view = studio.snapshot();
    function select(destination: Destination) {
        if (!kind) {
            return;
        }
        const world = typeof destination === 'string'
            ? {
                ...createWorld(studio.nextId()),
                name: projectName(destination, view.worlds),
                terrain: starterTerrain(destination)
            }
            : destination;
        const initial = prepareLaunch({ source: model, kind, destination: world, nextId: () => studio.nextId() });
        if (typeof initial === 'string') {
            report(initial);
            return;
        }
        report('');
        setChoice({ source, model, destination, initial, companion });
    }
    return { choice, cancelPlacement: () => setChoice(undefined), error, select, clearError: () => report('') };
}

export function LaunchStudio({ studio, source, back, cancel, travel }: LaunchStudioProps) {
    const [movement, setMovement] = useState(() => suggestedMovement(source));
    const companion = travel?.kind === 'Companion' ? movement : undefined;
    const [name, rename] = useState('');
    const model = travel?.kind === 'Companion'
        ? { ...travel.model, name: name.trim() || source.name }
        : travel?.model ?? source;
    const [kind, choose] = useState<LaunchKind | undefined>(travel?.kind);
    const view = studio.snapshot();
    const worlds = [view.world, ...view.worlds.filter((o) => o.id !== view.world.id)].filter((o) => !o.game);
    const { choice, cancelPlacement, error, select, clearError } = useLaunchPlacement({
        studio,
        kind,
        source,
        model,
        companion
    });
    function previous() {
        clearError();
        if (!kind || travel) {
            return back();
        }
        choose(undefined);
    }
    if (choice) {
        return <LaunchPlacement {...choice} studio={studio} back={cancelPlacement} cancel={cancel} />;
    }
    return (
        <>
            <LaunchHeader
                busy={view.busy}
                back={previous}
                title={companion ? 'Choose home' : kind ? 'Choose world' : 'Launch as…'}
                cancel={cancel}
            />
            <div className="launch-source">
                <Thumbnail item={model} />
                {companion
                    ? (
                        <label>
                            Companion name<input
                                maxLength={48}
                                placeholder={source.name}
                                value={name}
                                onChange={(event) => rename(event.target.value)}
                            />
                        </label>
                    )
                    : <strong>{source.name}</strong>}
                <small>{launchHint(kind, model, companion)}</small>
            </div>
            {companion && <MovementPicker movement={movement} choose={setMovement} disabled={view.busy} />}
            {error && <small role="alert" className="warning">{error}</small>}
            {kind
                ? <WorldChoices worlds={worlds} locked={view.busy} open={select} create={select} />
                : <LaunchTypes choose={choose} />}
        </>
    );
}

function LaunchTypes({ choose }: { choose: (kind: LaunchKind) => void; }) {
    return (
        <div className="launch-types">
            {launchTypes.map((name) => (
                <button key={name} aria-label={name} onClick={() => choose(name)}>
                    <strong>{name}</strong>
                    <small>{launches[name].hint}</small>
                </button>
            ))}
        </div>
    );
}
