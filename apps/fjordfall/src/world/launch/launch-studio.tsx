import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { originalStarter } from '../../layers/editable-starters.ts';
import type { CompanionMovement } from '../../play/travelling-companion.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { Terrain } from '../../terrain/landscapes.ts';
import { starterTerrain } from '../../terrain/starter-terrain.ts';
import { WorldChoices } from '../../terrain/world-choices.tsx';
import {
    createWorld,
    projectName,
    type FjordWorld,
    type WorldObject
} from '../fjord-world.ts';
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
import { CompanionPreview } from './companion-preview.tsx';
import { friendNotice, useLaunchRelease } from './launch-actions.tsx';
import { LaunchHeader } from './launch-header.tsx';
import { LaunchPlacement } from './launch-placement.tsx';
import { MovementPicker } from './movement-picker.tsx';

import './launch-studio.css';

export interface LaunchStudioProps {
    readonly here?: boolean;
    readonly travel?: { readonly model: WorldObject; readonly kind: LaunchKind; };
    readonly source: WorldObject;
    readonly studio: Studio;
    readonly back: () => void;
    readonly cancel: () => void;
}

export interface LaunchChoice {
    readonly withoutWings?: true;
    readonly model: WorldObject;
    readonly source: WorldObject;
    readonly destination: Destination;
    readonly initial: LaunchSearch | Launch;
}

export function createLaunchWorld(studio: Studio, landscape: Terrain['landscape']): FjordWorld {
    return {
        ...createWorld(studio.nextId()),
        name: projectName(landscape, studio.snapshot().worlds),
        terrain: starterTerrain(landscape)
    };
}

function suggestedMovement(source: WorldObject): CompanionMovement {
    if (source.swim) {
        return 'Swim';
    }
    return source.abilities?.enabled.includes('Fly') || source.travelDesign?.wings ? 'Fly' : 'Ground';
}

function launchHint(kind: LaunchKind | undefined, model: WorldObject, companion: CompanionMovement | undefined) {
    if (companion === 'Swim') {
        return 'Meet your companion near open water. It waits until you reach water.';
    }
    if (companion === 'Ground' && originalStarter(model.sketch.grid) === 'Trout') {
        return 'Meet your trout. Try swimming together. Choose Swim, then Archipelago.';
    }
    if (companion) {
        return 'Meet a copy that follows you between worlds. Your original stays here.';
    }
    if (kind === 'Building') {
        return 'This copy stays in one place. Its animated parts still play.';
    }
    if (kind === 'Vehicle' && model.travelDesign?.gait) {
        return model.travelDesign.gait.kind + ' as a copy of your drawing.';
    }
    return kind ? launches[kind].hint : 'Choose how to enter the world with a copy.';
}

interface PlacementInput {
    readonly withoutWings?: true;
    readonly named: boolean;
    readonly studio: Studio;
    readonly kind: LaunchKind | undefined;
    readonly source: WorldObject;
    readonly model: WorldObject;
    readonly companion: CompanionMovement | undefined;
}

function useLaunchPlacement({ named, studio, kind, source, model, companion, withoutWings }: PlacementInput) {
    const [choice, setChoice] = useState<LaunchChoice>();
    const [error, report] = useState('');
    const { friendLocked, release, another } = useLaunchRelease(studio);
    function select(destination: Destination, action: 'water' | 'meet' | 'preview' = 'preview') {
        if (!kind) {
            return;
        }
        const world = typeof destination === 'string' ? createLaunchWorld(studio, destination) : destination;
        const initial = prepareLaunch({
            source: model,
            origin: named ? undefined : studio.snapshot().world,
            kind,
            destination: world,
            nextId: studio.nextId,
            companion
        });
        if (action === 'water' && (typeof initial === 'string' || 'issue' in initial || initial.surface !== 'Water')) {
            studio.message('No clear water for this companion. Try another area on the map.');
            return;
        }
        if (typeof initial === 'string') {
            report(initial);
            return;
        }
        report('');
        if (action === 'meet' && !('issue' in initial)) {
            release({ source, model, destination, withoutWings }, initial, true);
            return;
        }
        setChoice({ source, model, destination, withoutWings, initial });
    }
    return {
        friendLocked,
        another,
        choice,
        cancelPlacement: () => setChoice(undefined),
        error,
        select,
        clearError: () => report('')
    };
}

export function LaunchStudio({ studio, source, back, cancel, travel, here }: LaunchStudioProps) {
    const details = useRef<HTMLDivElement>(null);
    const [movement, setMovement] = useState(() => suggestedMovement(source));
    const companion = travel?.kind === 'Companion' ? movement : undefined;
    const [extraWings, addWings] = useState(true);
    const [name, rename] = useState('');
    const model = travel?.kind === 'Companion'
        ? { ...travel.model, name: name.trim() || source.name }
        : travel?.model ?? source;
    const [kind, choose] = useState<LaunchKind | undefined>(travel?.kind);
    const view = studio.snapshot();
    const worlds = [view.world, ...view.worlds.filter((o) => o.id !== view.world.id)].filter((o) => !o.game);
    const selection = { kind, source, model, companion };
    const { friendLocked, another, choice, cancelPlacement, error, select, clearError } = useLaunchPlacement({
        studio,
        named: !!name.trim(),
        withoutWings: companion === 'Fly' && !extraWings ? true : undefined,
        ...selection
    });
    const openedHere = useRef(false);
    useLayoutEffect(() => {
        if (here && !openedHere.current) {
            openedHere.current = true;
            select(view.world);
        }
    }, [here, select, view.world]);
    const [changing, showWorlds] = useState(false);
    const local = companion && !view.world.game && companion !== 'Swim';
    useLayoutEffect(() => {
        if (changing && local) {
            const choices = details.current?.querySelector('.world-choices');
            choices?.scrollIntoView({ block: 'start' });
            choices?.querySelector('button')?.focus({ preventScroll: true });
        }
    }, [changing, local]);
    function previous() {
        if (changing && local) {
            showWorlds(false);
            return;
        }
        clearError();
        if (!kind || travel) {
            return back();
        }
        choose(undefined);
    }

    return (
        <>
            {choice && (
                <LaunchPlacement
                    key={choice.initial.destination.id}
                    {...choice}
                    studio={studio}
                    back={here ? back : cancelPlacement}
                    cancel={cancel}
                    findWater={() => select('Archipelago', 'water')}
                />
            )}
            <LaunchOptions hidden={!!choice}>
                <LaunchHeader
                    key={kind}
                    busy={view.busy}
                    back={previous}
                    title={companion ? 'Choose home' : kind ? 'Choose world' : 'Launch as…'}
                    cancel={cancel}
                />
                <div className="launch-details" ref={details}>
                    <LaunchSource {...selection} name={name} rename={rename} />
                    {companion && (
                        <MovementPicker
                            movement={movement}
                            choose={(next) => {
                                setMovement(next);
                                showWorlds(false);
                                clearError();
                            }}
                            disabled={view.busy}
                        />
                    )}
                    {error && <small role="alert" className="warning">{error}</small>}

                    {travel && (companion === 'Fly' || companion === 'Swim') && !choice && !changing && (
                        <CompanionPreview
                            studio={studio}
                            model={travel.model}
                            movement={companion}
                            extraWings={extraWings}
                            addWings={addWings}
                            tryWater={() => select('Archipelago', 'water')}
                            disabled={view.busy}
                        />
                    )}
                    {local && !changing && (
                        <>
                            <div className="friend-world">
                                <button
                                    className="primary"
                                    disabled={friendLocked}
                                    onClick={() => select(view.world, 'meet')}
                                >
                                    Here · {view.world.name}
                                </button>
                                <button onClick={() => showWorlds(true)}>Change world</button>
                            </div>
                            <small>
                                Here starts play now. Change world to choose a spot. {another && friendNotice}
                            </small>
                        </>
                    )}
                    {kind && (!local || changing) && (
                        <WorldChoices
                            studio={studio}
                            worlds={worlds}
                            locked={view.busy}
                            open={select}
                            create={select}
                        />
                    )}
                    {!travel && (
                        <LaunchOptions hidden={!!kind}>
                            <LaunchTypes choose={choose} />
                        </LaunchOptions>
                    )}
                </div>
            </LaunchOptions>
        </>
    );
}

function LaunchOptions({ hidden, children }: { readonly hidden: boolean; readonly children: React.ReactNode; }) {
    const opener = useRef<HTMLButtonElement | null>(null);
    useLayoutEffect(() => {
        if (!hidden) {
            opener.current?.focus({ preventScroll: true });
        }
    }, [hidden]);
    return (
        <div
            className="launch-options"
            hidden={hidden}
            onClickCapture={(event) => {
                if (event.target instanceof Element) {
                    opener.current = event.target.closest('button');
                }
            }}
        >
            {children}
        </div>
    );
}

interface LaunchSourceProps extends Pick<PlacementInput, 'model' | 'source' | 'kind' | 'companion'> {
    readonly name: string;
    readonly rename: (name: string) => void;
}
function LaunchSource({ model, source, kind, companion, name, rename }: LaunchSourceProps) {
    return (
        <div className="launch-source" data-movement={companion}>
            <Thumbnail item={model} fit={!!companion} />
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
