import { X } from 'lucide-react';
import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { Adventures, FeaturedAdventures } from '../games/adventures.tsx';
import { littleFjordVillage } from '../games/village/little-fjord-village.ts';
import type { Terrain } from '../terrain/landscapes.ts';
import { useResidentChoice } from '../terrain/resident-choice.tsx';
import { residentFor } from '../terrain/residents.ts';
import { starterTerrain } from '../terrain/starter-terrain.ts';
import { WorldChoices } from '../terrain/world-choices.tsx';
import { WorldDesigner } from '../terrain/world-designer.tsx';
import { projectName, type FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { FestivalHall } from './festival-hall.tsx';
import { MyIsland } from './my-island.tsx';
import { nordicWalk } from './nordic-walk.ts';
import { RouteBuilder } from './route-builder.tsx';
import { secretIslands } from './secret-islands.ts';
import { DiscoveryTrails } from './trails/discovery-trails.tsx';

interface WorldChooserProps {
    readonly studio: Studio;
    readonly enter: () => void;
    readonly close: () => void;
    readonly open: (world: FjordWorld | string, meet?: boolean) => void;
    readonly create: (terrain: Terrain, meet?: boolean) => void;
    readonly locked: boolean;
}

type WorldDetail = 'Trails' | 'Route' | 'Design' | 'Island' | 'Festival';

function useWorldDetail(dialog: React.RefObject<HTMLDialogElement | null>) {
    const [detail, setDetail] = useState<WorldDetail>();
    const origin = useRef<HTMLButtonElement | null>(null);
    const position = useRef(0);
    function visit(next: WorldDetail, button: HTMLButtonElement) {
        position.current = dialog.current?.querySelector('.world-choices')?.scrollTop ?? 0;
        origin.current = button;
        history.pushState({ worldDetail: next }, '');
        setDetail(next);
    }

    useLayoutEffect(() => {
        const panel = dialog.current;
        if (!panel) {
            return;
        }
        if (!detail) {
            if (origin.current) {
                panel.querySelector('.world-choices')?.scrollTo(0, position.current);
                const launcher = origin.current.isConnected
                    ? origin.current
                    : panel.querySelector<HTMLButtonElement>('.design-world');
                launcher?.focus({ preventScroll: true });
                origin.current = null;
            }
            return;
        }
        panel.querySelector<HTMLButtonElement>('.world-return')?.focus();
        // A template opens a child panel on this same dialog. Unwind it before leaving Design.
        function back() {
            if (panel?.ariaLabel !== 'Choose world') {
                history.pushState({ worldDetail: detail }, '');
                panel?.dispatchEvent(new Event('cancel', { cancelable: true }));
                return;
            }
            setDetail(undefined);
        }
        window.addEventListener('popstate', back);
        return () => window.removeEventListener('popstate', back);
    }, [dialog, detail]);
    return { detail, visit };
}

export function WorldChooser({ studio, enter, close, open, create, locked }: WorldChooserProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [pending, setPending] = useState(false);
    const { detail, visit } = useWorldDetail(dialog);
    const [featured, showFeatured] = useState(true);
    useEffect(() => {
        dialog.current?.showModal();
    }, []);

    return (
        <dialog
            data-steps
            ref={dialog}
            aria-label="Choose world"
            onClose={() => {
                if (detail && history.state?.worldDetail === detail) {
                    history.back();
                }
                close();
            }}
            onCancel={(event) => {
                if (pending || detail) {
                    event.preventDefault();
                    if (!pending && dialog.current?.ariaLabel === 'Choose world') {
                        history.back();
                    }
                }
            }}
        >
            {pending && <strong role="status">Saving adventure…</strong>}
            <div inert={pending} data-panel-root style={{ display: 'contents' }}>
                <div className="row">
                    <WorldDestinations {...{ studio, enter, detail, visit, featured, showFeatured }} />
                    <button aria-label="Close" onClick={() => dialog.current?.close()}>
                        <X />
                    </button>
                </div>
                {!studio.room && <TrailOptions {...{ detail, studio, open, locked }} />}
                {detail === 'Island' && <MyIsland studio={studio} enter={enter} />}
                {detail === 'Festival' && <FestivalHall {...{ studio, enter, pending, setPending }} />}
                <PlayChoices
                    {...{ detail, visit, featured, studio, open, create, locked, enter, pending, setPending }}
                />
            </div>
        </dialog>
    );
}

function TrailOptions(
    { detail, studio, open, locked }: Pick<PlayChoicesProps, 'detail' | 'studio' | 'open' | 'locked'>
) {
    return (
        <>
            {detail === 'Trails' && (
                <DiscoveryTrails
                    worlds={studio.snapshot().worlds}
                    createId={() => studio.nextId()}
                    open={open}
                    locked={locked}
                />
            )}
            {detail === 'Route' && (
                <RouteBuilder
                    worlds={studio.snapshot().worlds}
                    createId={() => studio.nextId()}
                    open={(world) => open(world, false)}
                    locked={locked}
                />
            )}
        </>
    );
}

interface WorldDestinationsProps extends ReturnType<typeof useWorldDetail> {
    readonly studio: Studio;
    readonly enter: () => void;
    readonly featured: boolean;
    readonly showFeatured: (active: boolean) => void;
}

function WorldDestinations({ studio, enter, detail, visit, featured, showFeatured }: WorldDestinationsProps) {
    if (detail) {
        return (
            <>
                <button className="world-return" onClick={() => history.back()}>
                    {detail !== 'Design' ? 'Back' : 'Back to worlds'}
                </button>
                {detail === 'Design' && <small>Close clears design</small>}
            </>
        );
    }
    return (
        <div className="world-modes">
            <Adventures studio={studio} enter={enter} />
            <button onClick={() => showFeatured(!featured)}>
                {featured ? 'Worlds' : 'Back to featured'}
            </button>
            <button
                className="design-world"
                aria-label="Design your world"
                onClick={(event) => visit('Design', event.currentTarget)}
            >
                Design
            </button>
        </div>
    );
}

interface PlayChoicesProps extends Omit<WorldChooserProps, 'close'>, ReturnType<typeof useWorldDetail> {
    readonly featured: boolean;
    readonly pending: boolean;
    readonly setPending: (pending: boolean) => void;
}

function PlayChoices(
    { featured, detail, visit, studio, enter, pending, setPending, locked, open, create }: PlayChoicesProps
) {
    const residents = useResidentChoice();
    const view = studio.snapshot();
    return (
        <>
            <WorldDesigner
                active={detail === 'Design'}
                quality={studio.graphics.choice}
                locked={locked}
                create={create}
            />
            <div style={{ display: detail ? 'none' : 'contents' }}>
                <WorldChoices
                    studio={studio}
                    key={featured ? 'featured' : 'worlds'}
                    residentChoice={residents}
                    worlds={view.worlds}
                    current={view.world.id}
                    locked={locked}
                    open={(slot) => open(slot.id)}
                    create={(name) => {
                        const terrain = starterTerrain(name);
                        create(terrain, residentFor(terrain) ? residents.meet : undefined);
                    }}
                >
                    {featured && <FeaturedAdventures {...{ studio, enter, pending, setPending }} />}
                    {featured && view.worlds.length > 0 && (
                        <button
                            className="island-start"
                            onClick={(event) => visit('Island', event.currentTarget)}
                        >
                            My island
                        </button>
                    )}
                    {featured && !studio.room && (
                        <DiscoverWorld {...{ locked, visit, studio, open, meet: residents.meet }} />
                    )}
                    {featured && !studio.room && view.worlds.some((world) => world.objects.length > 0) && (
                        <button
                            className="island-start"
                            onClick={(e) => visit('Route', e.currentTarget)}
                        >
                            My secret route
                        </button>
                    )}
                    {featured && !studio.room && (
                        <button
                            className="island-start"
                            onClick={(e) => visit('Festival', e.currentTarget)}
                        >
                            Festival of Inventions
                        </button>
                    )}
                </WorldChoices>
            </div>
        </>
    );
}

interface DiscoverWorldProps extends Pick<PlayChoicesProps, 'locked' | 'visit' | 'open' | 'studio'> {
    readonly meet: boolean;
}
function DiscoverWorld({ locked, visit, studio, open, meet }: DiscoverWorldProps) {
    const view = studio.snapshot();
    function explore(build: typeof nordicWalk | typeof secretIslands | typeof littleFjordVillage) {
        const world = build(studio.nextId());
        open({ ...world, name: projectName(world.name, view.worlds) }, build === littleFjordVillage && meet);
    }
    return (
        <>
            <button
                className="island-start"
                disabled={locked}
                onClick={(e) => visit('Trails', e.currentTarget)}
            >
                Discovery trails
            </button>
            <button
                className="island-start"
                disabled={locked}
                onClick={() => explore(littleFjordVillage)}
            >
                Little Fjord Village
            </button>
            <button className="island-start" disabled={locked} onClick={() => explore(nordicWalk)}>
                Follow the stream
            </button>
            <button className="island-start" disabled={locked} onClick={() => explore(secretIslands)}>
                Secret islands
            </button>
        </>
    );
}
