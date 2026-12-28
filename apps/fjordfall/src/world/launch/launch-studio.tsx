import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { originalStarter } from '../../layers/editable-starters.ts';
import type { CompanionMovement } from '../../play/companions/travelling-companion.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { WorldChoices } from '../../terrain/world-choices.tsx';
import type { WorldObject } from '../fjord-world.ts';
import type { Destination } from '../release-creation.ts';
import {
    launches,
    launchTypes,
    type Launch,
    type LaunchKind,
    type LaunchSearch
} from '../release/launch.ts';
import type { Studio } from '../studio.ts';
import { CompanionPreview } from './companion-preview.tsx';
import { friendNotice } from './launch-actions.tsx';
import { LaunchHeader } from './launch-header.tsx';
import { LaunchPlacement } from './launch-placement.tsx';
import { MovementPicker } from './movement-picker.tsx';

import './launch-studio.css';
import { useLaunchPlacement, type PlacementInput } from './use-launch-placement.ts';

export interface LaunchStudioProps {
    readonly originalRoute?: string;
    readonly travelPreview?: 'here' | 'choose';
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

function useLaunchStudio({ studio, source, back, cancel, travel, travelPreview }: LaunchStudioProps) {
    const here = travelPreview === 'here';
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
    const others = view.worlds.filter((world) => !world.game && world.id !== view.world.id);
    const worlds = travelPreview === 'choose' || view.world.game ? others : [view.world, ...others];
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

    return {
        navigation: { choice, studio, here, back, cancelPlacement, cancel, select, kind, view, previous, companion },
        creation: { details, selection, name, rename, error, travel },
        motion: { movement, setMovement, clearError, extraWings, addWings },
        destination: { showWorlds, changing, local, friendLocked, another, worlds, choose }
    };
}

export function LaunchStudio(props: LaunchStudioProps) {
    const model = useLaunchStudio(props);
    const {
        navigation: { choice, studio, here, back, cancelPlacement, cancel, select, kind, view, previous, companion }
    } = model;
    return (
        <>
            {choice && (
                <LaunchPlacement
                    key={choice.initial.destination.id}
                    {...choice}
                    studio={studio}
                    travelPreview={props.travelPreview}
                    originalRoute={props.originalRoute}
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
                <LaunchDetails {...model} />
            </LaunchOptions>
        </>
    );
}
function LaunchDetails(
    {
        navigation: { choice, studio, select, kind, view, companion },
        creation: { details, selection, name, rename, error, travel },
        motion: { movement, setMovement, clearError, extraWings, addWings },
        destination: { showWorlds, changing, local, friendLocked, another, worlds, choose }
    }: ReturnType<typeof useLaunchStudio>
) {
    return (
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
            {local && !changing && <LocalHome {...{ view, friendLocked, select, showWorlds, another }} />}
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

interface LocalHomeProps
    extends
        Pick<ReturnType<typeof useLaunchStudio>['navigation'], 'view' | 'select'>,
        Pick<ReturnType<typeof useLaunchStudio>['destination'], 'showWorlds' | 'friendLocked' | 'another'> {}
function LocalHome({ view, friendLocked, select, showWorlds, another }: LocalHomeProps) {
    return (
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
    );
}
