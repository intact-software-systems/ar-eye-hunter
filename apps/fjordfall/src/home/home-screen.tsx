import {
    BookOpen,
    Compass,
    Image,
    Map,
    Pencil,
    Play,
    Settings,
    UserRound,
    Users,
    X
} from 'lucide-react';
import {
    useEffect,
    useRef,
    useState,
    type MouseEvent
} from 'react';

import { ExplorerEditor } from '../controls/explorer/explorer-editor.tsx';
import { DeviceSettings } from '../controls/settings/device-settings.tsx';
import type { SoundBank } from '../controls/sound-bank.ts';
import { Adventures, FeaturedAdventures } from '../games/adventures.tsx';
import { LibraryPanel } from '../library/library-panel.tsx';
import { Together } from '../multiplayer/together.tsx';
import { Thumbnail } from '../rules/target-picker.tsx';
import { savedWorldName } from '../terrain/favourites/world-favourites.ts';
import { LandscapePreview } from '../terrain/landscape-preview.tsx';
import type { Terrain } from '../terrain/landscapes.ts';
import { useResidentChoice } from '../terrain/resident-choice.tsx';
import { residentFor } from '../terrain/residents.ts';
import { starterTerrain } from '../terrain/starter-terrain.ts';
import { WorldChoices } from '../terrain/world-choices.tsx';
import { WorldDesigner } from '../terrain/world-designer.tsx';
import {
    createObject,
    createWorld,
    projectName,
    type FjordWorld
} from '../world/fjord-world.ts';
import { canSwitchWorld } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { LagoonDemo } from './lagoon-demo.tsx';
import { LagoonLife } from './lagoon-life.tsx';
import lagoon from './lagoon.webp';
import { MyIsland } from './my-island.tsx';
import './home-screen.css';

type Panel = 'My explorer' | 'Choose world' | 'My library' | 'Play together' | 'Settings';

interface PanelSession {
    readonly name: Panel;
    readonly key: number;
}

interface HomeProps {
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly enter: () => void;
}

export function HomeScreen({ studio, audio, enter }: HomeProps) {
    const [demo, setDemo] = useState(false);
    const { open, create } = useHomeWorlds(studio, enter);
    const [panel, setPanel] = useState<PanelSession>();
    const panelKey = useRef(0);

    // Focus can return to the launcher before the previous dialog's close event arrives.
    function openPanel(name: Panel) {
        panelKey.current += 1;
        setPanel({ name, key: panelKey.current });
    }

    const view = studio.snapshot();
    const returning = view.worlds.length > 0;
    const locked = !canSwitchWorld(view);
    function explore() {
        audio.unlock();
        setDemo(true);
    }
    if (demo) {
        return <LagoonDemo studio={studio} audio={audio} close={() => setDemo(false)} />;
    }
    return (
        <main className="home-screen">
            <img className="home-landscape" src={lagoon} alt="Fjordfall lagoon" />
            <LagoonLife
                still={studio.graphics.level === 0}
                explore={explore}
                choose={() => openPanel('Choose world')}
            />
            <HomeMenu
                openPanel={openPanel}
                studio={studio}
                returning={returning}
                locked={locked}
                drawNew={() => create(starterTerrain('Blank world'))}
                enter={enter}
                explore={explore}
            />
            {returning && <RecentProjects studio={studio} locked={locked} open={open} />}
            {view.notice && (
                <button className="notice" role="alert" onClick={() => studio.message('')}>
                    {view.notice}
                    <X />
                </button>
            )}
            {panel && (
                <HomePanel
                    key={panel.key}
                    panel={panel.name}
                    studio={studio}
                    enter={enter}
                    close={() => setPanel((current) => current === panel ? undefined : current)}
                    open={open}
                    create={create}
                    locked={locked}
                />
            )}
        </main>
    );
}

function useHomeWorlds(studio: Studio, enter: () => void) {
    const residents = useResidentChoice();
    const view = studio.snapshot();
    async function open(world: FjordWorld | string, meet?: boolean) {
        const id = typeof world === 'string' ? world : world.id;
        if (view.world.id !== id) {
            await studio.files.switchWorld(world);
        }
        if (studio.snapshot().world.id === id) {
            if (meet !== undefined) {
                residents.setWorld(id, meet);
                studio.mode('Play');
            }
            enter();
        }
    }
    function create(terrain: Terrain, meet?: boolean) {
        void open(
            { ...createWorld(studio.nextId()), name: projectName(terrain.landscape, view.worlds), terrain },
            meet
        );
    }
    return { open, create };
}

interface HomePanelProps {
    readonly panel: Panel;
    readonly studio: Studio;
    readonly enter: () => void;
    readonly close: () => void;
    readonly open: (id: string) => void;
    readonly create: (terrain: Terrain, meet?: boolean) => void;
    readonly locked: boolean;
}
type PlayMode = 'Island' | 'Play' | 'Quick world' | 'Design';

function HomePanel({ panel, studio, enter, close, open, create, locked }: HomePanelProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [pending, setPending] = useState(false);
    const [mode, setMode] = useState<PlayMode>('Play');
    useEffect(() => {
        dialog.current?.showModal();
    }, []);

    return (
        <dialog
            className={panel === 'My explorer' ? 'explorer-window' : undefined}
            data-steps
            ref={dialog}
            aria-label={panel}
            onClose={close}
            onCancel={(event) => {
                if (pending) {
                    event.preventDefault();
                }
            }}
        >
            {pending && <strong role="status">Saving adventure…</strong>}
            <div inert={pending} data-panel-root style={{ display: 'contents' }}>
                <div className="row">
                    {mode === 'Island'
                        ? <button onClick={() => setMode('Play')}>Back</button>
                        : panel === 'Choose world'
                        ? (
                            <div className="world-modes">
                                <Adventures studio={studio} enter={enter} />
                                <button
                                    aria-pressed={mode === 'Quick world'}
                                    onClick={() => setMode(mode === 'Quick world' ? 'Play' : 'Quick world')}
                                >
                                    Quick world
                                </button>
                                <button aria-pressed={mode === 'Design'} onClick={() => setMode('Design')}>
                                    Design your world
                                </button>
                            </div>
                        )
                        : <strong>{panel}</strong>}
                    <button aria-label="Close" onClick={() => dialog.current?.close()}>
                        <X />
                    </button>
                </div>
                {mode === 'Island' && <MyIsland studio={studio} enter={enter} />}
                {panel === 'Choose world' && mode !== 'Island' && (
                    <PlayChoices
                        island={() => setMode('Island')}
                        {...{ mode, studio, open, create, locked, enter, pending, setPending }}
                    />
                )}
                {panel === 'My library' && <LibraryPanel studio={studio} close={enter} expanded>{null}</LibraryPanel>}
                {panel === 'Play together' && <Together studio={studio} expanded />}
                {panel === 'My explorer' && <ExplorerEditor studio={studio} close={() => dialog.current?.close()} />}
                {panel === 'Settings' && <DeviceSettings studio={studio} />}
            </div>
        </dialog>
    );
}

interface PlayChoicesProps extends Omit<HomePanelProps, 'panel' | 'close'> {
    readonly mode: PlayMode;
    readonly island: () => void;
    readonly pending: boolean;
    readonly setPending: (pending: boolean) => void;
}

function PlayChoices({ island, mode, studio, enter, pending, setPending, locked, open, create }: PlayChoicesProps) {
    const residents = useResidentChoice();
    const view = studio.snapshot();
    const design = mode === 'Design';
    return (
        <>
            <WorldDesigner
                active={design}
                quality={studio.graphics.choice}
                locked={locked}
                create={(terrain) => create(terrain)}
            />
            {!design && (
                <WorldChoices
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
                    {mode === 'Play' && view.worlds.length > 0 && (
                        <button className="island-start" onClick={island}>My island</button>
                    )}
                    {mode === 'Play' && <FeaturedAdventures {...{ studio, enter, pending, setPending }} />}
                </WorldChoices>
            )}
        </>
    );
}

interface HomeMenuProps {
    readonly studio: Studio;
    readonly openPanel: (panel: Panel) => void;
    readonly returning: boolean;
    readonly locked: boolean;
    readonly drawNew: () => void;
    readonly enter: () => void;
    readonly explore: () => void;
}

function HomeMenu({ studio, openPanel, returning, locked, drawNew, enter, explore }: HomeMenuProps) {
    function launchPanel(event: MouseEvent<HTMLButtonElement>, panel: Panel) {
        // WebKit needs a focus target to return to after a tap.
        event.currentTarget.focus({ preventScroll: true });
        openPanel(panel);
    }
    return (
        <>
            <HomeTools launchPanel={launchPanel} />
            <section className="home-intro">
                <svg className="summits" viewBox="0 0 124 62" aria-hidden>
                    <path d="M4 56L44 14L64 35L91 7L120 39" fill="none" stroke="currentColor" strokeWidth="10" />
                </svg>
                <h1>Fjordfall</h1>
                {returning && <Continue studio={studio} enter={enter} />}
                <div role="group" aria-labelledby="home-create">
                    <button
                        className={returning ? undefined : 'primary'}
                        disabled={returning && locked}
                        aria-labelledby="home-create home-draw"
                        onClick={returning ? drawNew : enter}
                    >
                        <strong id="home-create">
                            <Pencil />Create
                        </strong>
                        <span id="home-draw">{returning ? 'Draw new' : 'Start drawing'}</span>
                    </button>
                </div>
                <div role="group" aria-labelledby="home-play">
                    <button
                        aria-labelledby="home-play home-worlds"
                        onClick={(event) => launchPanel(event, 'Choose world')}
                    >
                        <strong id="home-play">
                            <Map />Play
                        </strong>
                        <span id="home-worlds">Choose world or adventure</span>
                    </button>
                </div>
                <button className="explore" onClick={explore}>
                    <Compass />Explore lagoon
                </button>
            </section>
        </>
    );
}

function Continue({ studio, enter }: Pick<HomeMenuProps, 'studio' | 'enter'>) {
    const { mode, world, pending, draft, selected, worlds } = studio.snapshot();
    const item = mode === 'Draw'
        ? createObject(world, 'preview', { x: 0, z: 0 })
        : mode === 'Create'
        ? draft
        : pending ?? world.objects.find((object) => object.id === selected) ?? world.objects.at(-1);
    const name = savedWorldName(worlds, world);
    const cue = mode === 'Build' && pending ? 'Place in world' : mode;
    return (
        <button
            className="primary resume"
            onClick={enter}
            aria-label="Continue"
            aria-description={cue + ' · ' + name}
        >
            {item && (item.sketch.grid.some(Boolean) || Object.keys(item.sketch.overrides).length)
                ? <Thumbnail item={item} fit />
                : world.terrain
                ? <LandscapePreview terrain={world.terrain} />
                : <Play />}
            <span>
                Continue<small>
                    <bdi>{name}</bdi> · <span>{cue}</span>
                </small>
            </span>
        </button>
    );
}

interface HomeToolsProps {
    readonly launchPanel: (event: MouseEvent<HTMLButtonElement>, panel: Panel) => void;
}

function HomeTools({ launchPanel }: HomeToolsProps) {
    return (
        <nav className="home-tools" aria-label="Fjordfall tools">
            <button aria-label="My explorer" onClick={(event) => launchPanel(event, 'My explorer')}>
                <UserRound />
                <span>My explorer</span>
                <span className="explorer-short">Me</span>
            </button>
            <button onClick={(event) => launchPanel(event, 'Play together')}>
                <Users />Play together
            </button>
            <button onClick={(event) => launchPanel(event, 'My library')}>
                <BookOpen />My library
            </button>
            <button
                aria-label="Settings"
                onClick={(event) => launchPanel(event, 'Settings')}
            >
                <Settings />
            </button>
        </nav>
    );
}

interface RecentProjectsProps {
    readonly studio: Studio;
    readonly locked: boolean;
    readonly open: (id: string) => void;
}

function RecentProjects({ studio, locked, open }: RecentProjectsProps) {
    const { worlds, world, draftSaveFailed, draftSaving, status } = studio.snapshot();
    if (draftSaveFailed && status === 'Saved') {
        return (
            <div className="projects" role="alert">
                <button
                    className="warning"
                    disabled={draftSaving}
                    onClick={() => studio.retryWorkspace()}
                    aria-labelledby="retry-draft"
                    aria-describedby="retry-hint"
                >
                    <strong id="retry-draft">Retry draft save</strong>
                    <span id="retry-hint">Save before switching worlds</span>
                </button>
            </div>
        );
    }
    return (
        <section className="projects" aria-label="Recent projects">
            {worlds.slice(0, 3).map((slot) => {
                const name = savedWorldName(worlds, slot);
                const item = slot.objects.at(-1) ?? createObject(slot, 'preview', { x: 0, z: 0 });
                return (
                    <button
                        key={slot.id}
                        disabled={locked && slot.id !== world.id}
                        aria-label={'Open ' + name}
                        onClick={() => open(slot.id)}
                    >
                        {item.sketch.grid.some(Boolean)
                            ? <Thumbnail item={item} fit />
                            : slot.terrain
                            ? <LandscapePreview terrain={slot.terrain} />
                            : <Image />}
                        <span>{name}</span>
                    </button>
                );
            })}
        </section>
    );
}
