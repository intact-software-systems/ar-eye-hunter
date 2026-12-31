import {
    BookOpen,
    Compass,
    Map,
    Pencil,
    Settings,
    UserRound,
    Users,
    X
} from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState,
    type MouseEvent
} from 'react';

import { useHomePanelBack } from '../controls/actions/dialog-back.ts';
import { ExplorerEditor } from '../controls/explorer/explorer-editor.tsx';
import type { ReturnToPlay } from '../controls/return-to-play.ts';
import { DeviceSettings } from '../controls/settings/device-settings.tsx';
import type { SoundBank } from '../controls/sound-bank.ts';
import { LibraryPanel } from '../library/collection/library-panel.tsx';
import { Together } from '../multiplayer/together.tsx';
import type { Terrain } from '../terrain/landscapes.ts';
import { useResidentChoice } from '../terrain/resident-choice.tsx';
import { starterTerrain } from '../terrain/starter-terrain.ts';
import {
    createWorld,
    projectName,
    type FjordWorld
} from '../world/fjord-world.ts';
import { canSwitchWorld } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { useHomeViews } from './home-view.tsx';
import { LagoonDemo } from './lagoon-demo.tsx';
import { LagoonLife } from './lagoon-life.tsx';
import lagoon from './lagoon.avif';
import { Continue } from './project-cards.tsx';
import { RecentProjects } from './recent-projects.tsx';
import { WorldChooser } from './world-chooser.tsx';
import './home-screen.css';

type Panel = 'My explorer' | 'Choose world' | 'My library' | 'Play together' | 'Settings';

interface PanelSession {
    readonly name: Panel;
    readonly key: number;
}

interface HomeProps {
    readonly resumeCue?: ReturnToPlay.ResumeCue;
    readonly resume: () => void;
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly enter: () => void;
}

export function HomeScreen({ studio, audio, enter, resume, resumeCue }: HomeProps) {
    const [demo, setDemo] = useState(false);
    const { open, create } = useHomeWorlds(studio, enter);
    const { panel, openPanel, closePanel } = useHomePanel();
    const view = studio.snapshot();
    const home = useHomeViews(view.worlds);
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
            <img
                className="home-landscape"
                src={lagoon}
                alt="Fjordfall lagoon"
                onError={(event) => {
                    event.currentTarget.hidden = true;
                }}
            />
            <LagoonLife
                still={studio.graphics.level === 0}
                explore={explore}
                choose={() => openPanel('Choose world')}
            />
            <HomeMenu
                resume={resume}
                resumeCue={resumeCue}
                openPanel={openPanel}
                studio={studio}
                returning={returning}
                home={home}
                locked={locked}
                newWorld={() => create(starterTerrain('Blank world'))}
                enter={enter}
                explore={explore}
            />
            {returning && (
                <RecentProjects home={home} studio={studio} locked={locked} open={open} suspended={!!resumeCue} />
            )}
            {view.notice && (
                <button
                    className="notice"
                    role="alert"
                    onClick={() => studio.message('')}
                >
                    {view.notice}
                    <X />
                </button>
            )}
            {panel && <SelectedPanel {...{ panel, studio, enter, closePanel, open, create, locked }} />}
        </main>
    );
}

function useHomePanel() {
    const [panel, setPanel] = useState<PanelSession>();
    const panelKey = useRef(0);

    // Focus can return to the launcher before the previous dialog's close event arrives.
    function openPanel(name: Panel) {
        panelKey.current += 1;
        setPanel({ name, key: panelKey.current });
    }
    function closePanel() {
        setPanel((current) => current === panel ? undefined : current);
    }

    return { panel, openPanel, closePanel };
}

interface SelectedPanelProps extends ReturnType<typeof useHomeWorlds>, Pick<HomeProps, 'studio' | 'enter'> {
    readonly panel: PanelSession;
    readonly closePanel: () => void;
    readonly locked: boolean;
}

function SelectedPanel({ panel, studio, enter, closePanel, open, create, locked }: SelectedPanelProps) {
    return panel.name === 'Choose world'
        ? (
            <WorldChooser
                key={panel.key}
                studio={studio}
                enter={enter}
                close={closePanel}
                open={open}
                create={create}
                locked={locked}
            />
        )
        : (
            <HomePanel
                key={panel.key}
                panel={panel.name}
                studio={studio}
                enter={enter}
                close={closePanel}
            />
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
    readonly panel: Exclude<Panel, 'Choose world'>;
    readonly studio: Studio;
    readonly enter: () => void;
    readonly close: () => void;
}

function HomePanel({ panel, studio, enter, close }: HomePanelProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const previous = useRef<HTMLElement>(null);
    const back = useHomePanelBack(dialog, panel);
    useLayoutEffect(() => {
        const element = dialog.current!;
        element.showModal();
        previous.current?.focus();
        return () => {
            if (document.activeElement instanceof HTMLElement && element.contains(document.activeElement)) {
                previous.current = document.activeElement;
            }
            element.close();
        };
    }, []);

    return (
        <dialog
            className={panel === 'My explorer' ? 'explorer-window' : undefined}
            data-steps
            ref={dialog}
            aria-label={panel}
            onCancel={back.cancel}
            onClose={(event) => {
                if (!studio.snapshot().testing && !event.currentTarget.open) {
                    close();
                }
            }}
        >
            <div data-panel-root style={{ display: 'contents' }}>
                <div className={panel === 'My library' ? 'row worlds-heading' : 'row'}>
                    <strong>{panel}</strong>
                    <button aria-label="Close" onClick={back.close}>
                        <X />
                    </button>
                </div>
                {panel === 'My library' && <LibraryPanel studio={studio} close={enter} expanded>{null}</LibraryPanel>}
                {panel === 'Play together' && <Together studio={studio} expanded />}
                {panel === 'My explorer' && <ExplorerEditor studio={studio} close={back.close} />}
                {panel === 'Settings' && <DeviceSettings studio={studio} />}
            </div>
        </dialog>
    );
}

interface HomeMenuProps {
    readonly resumeCue?: ReturnToPlay.ResumeCue;
    readonly resume: () => void;
    readonly home: ReturnType<typeof useHomeViews>;
    readonly studio: Studio;
    readonly openPanel: (panel: Panel) => void;
    readonly returning: boolean;
    readonly locked: boolean;
    readonly newWorld: () => void;
    readonly enter: () => void;
    readonly explore: () => void;
}

function HomeMenu(props: HomeMenuProps) {
    const { home, resume, resumeCue, studio, openPanel, returning, locked, newWorld, enter, explore } = props;
    const separate = !!studio.snapshot().world.game;
    function launchPanel(event: MouseEvent<HTMLButtonElement>, panel: Panel) {
        // WebKit needs a focus target to return to after a tap.
        event.currentTarget.focus({ preventScroll: true });
        openPanel(panel);
    }
    return (
        <>
            <HomeTools launchPanel={launchPanel} archiving={studio.savingPlacement} />
            <section className="home-intro">
                <svg className="summits" viewBox="0 0 124 62" aria-hidden>
                    <path d="M4 56L44 14L64 35L91 7L120 39" fill="none" stroke="currentColor" strokeWidth="10" />
                </svg>
                <h1>Fjordfall</h1>
                {returning && <Continue home={home} resumeCue={resumeCue} studio={studio} resume={resume} />}
                <CreateButton {...{ studio, returning, locked, separate, newWorld, enter }} />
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
                <div className="explore">
                    {returning && !separate && <button disabled={locked} onClick={newWorld}>New world</button>}
                    <button onClick={explore}>
                        <Compass />Explore lagoon
                    </button>
                </div>
            </section>
        </>
    );
}

interface HomeToolsProps {
    readonly archiving: boolean;
    readonly launchPanel: (event: MouseEvent<HTMLButtonElement>, panel: Panel) => void;
}

function HomeTools({ launchPanel, archiving }: HomeToolsProps) {
    return (
        <nav className="home-tools" aria-label="Fjordfall tools">
            <button aria-label="My explorer" onClick={(event) => launchPanel(event, 'My explorer')}>
                <UserRound />
                <span>My explorer</span>
                <span className="explorer-short">Me</span>
            </button>
            <button disabled={archiving} onClick={(event) => launchPanel(event, 'Play together')}>
                <Users />Play together
            </button>
            <button disabled={archiving} onClick={(event) => launchPanel(event, 'My library')}>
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

interface CreateProps extends Pick<HomeMenuProps, 'studio' | 'returning' | 'locked' | 'newWorld' | 'enter'> {
    readonly separate: boolean;
}

function CreateButton({ studio, returning, locked, separate, newWorld, enter }: CreateProps) {
    async function drawHere() {
        if (!returning) {
            enter();
            return;
        }
        if (separate) {
            newWorld();
            return;
        }
        if (await studio.freshPaper()) {
            enter();
        }
    }
    return (
        <div role="group" aria-labelledby="home-create">
            <button
                className={returning ? undefined : 'primary'}
                disabled={returning && locked}
                aria-label={separate ? 'New world' : undefined}
                aria-labelledby={separate ? undefined : 'home-create home-draw'}
                onClick={drawHere}
            >
                <strong id="home-create">
                    <Pencil />Create
                </strong>
                <span id="home-draw">{separate ? 'New world' : returning ? 'Draw new' : 'Start drawing'}</span>
            </button>
        </div>
    );
}
