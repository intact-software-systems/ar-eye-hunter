import {
    BookOpen,
    Compass,
    Image,
    Pencil,
    Play,
    Settings,
    Users,
    X
} from 'lucide-react';
import {
    useEffect,
    useRef,
    useState
} from 'react';

import { DeviceSettings } from '../controls/settings/device-settings.tsx';
import type { SoundBank } from '../controls/sound-bank.ts';
import { Adventures } from '../games/adventures.tsx';
import { LibraryPanel } from '../library/library-panel.tsx';
import { Together } from '../multiplayer/together.tsx';
import { Thumbnail } from '../rules/target-picker.tsx';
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
import type { Studio } from '../world/studio.ts';
import { LagoonDemo } from './lagoon-demo.tsx';
import { LagoonLife } from './lagoon-life.tsx';
import lagoon from './lagoon.webp';
import './home-screen.css';

type Panel = 'Choose world' | 'My library' | 'Play together' | 'Settings';
interface HomeProps {
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly enter: () => void;
}
export function HomeScreen({ studio, audio, enter }: HomeProps) {
    const [demo, setDemo] = useState(false);
    const residents = useResidentChoice();
    const [panel, setPanel] = useState<Panel>();

    const view = studio.snapshot();
    const returning = view.worlds.length > 0;
    const locked = view.status !== 'Saved' || view.draftSaving;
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
            <LagoonLife still={studio.graphics.level === 0} explore={explore} choose={() => setPanel('Choose world')} />
            <HomeMenu setPanel={setPanel} returning={returning} enter={enter} explore={explore} />
            {returning && <RecentProjects worlds={view.worlds} current={view.world.id} locked={locked} open={open} />}
            {view.notice && (
                <button className="notice" role="alert" onClick={() => studio.message('')}>
                    {view.notice}
                    <X />
                </button>
            )}
            {panel && (
                <HomePanel
                    panel={panel}
                    studio={studio}
                    enter={enter}
                    close={() => setPanel(undefined)}
                    open={open}
                    create={create}
                    locked={locked}
                />
            )}
        </main>
    );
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
function HomePanel({ panel, studio, enter, close, open, create, locked }: HomePanelProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [design, setDesign] = useState(false);
    const residents = useResidentChoice();
    const view = studio.snapshot();
    useEffect(() => {
        dialog.current?.showModal();
    }, []);
    return (
        <dialog ref={dialog} aria-label={panel} onClose={close}>
            <div className="row">
                {panel === 'Choose world'
                    ? (
                        <div className="world-modes">
                            <Adventures studio={studio} enter={enter} />
                            <button aria-pressed={!design} onClick={() => setDesign(false)}>Quick world</button>
                            <button aria-pressed={design} onClick={() => setDesign(true)}>
                                Design your world
                            </button>
                        </div>
                    )
                    : <strong>{panel}</strong>}
                <button aria-label="Close" onClick={() => dialog.current?.close()}>
                    <X />
                </button>
            </div>
            {panel === 'Choose world' && (
                <WorldDesigner
                    active={design}
                    quality={studio.graphics.choice}
                    locked={locked}
                    create={(terrain) => create(terrain)}
                />
            )}
            {panel === 'Choose world' && !design && (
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
                />
            )}
            {panel === 'My library' && <LibraryPanel studio={studio} close={enter} expanded>{null}</LibraryPanel>}
            {panel === 'Play together' && <Together studio={studio} expanded />}
            {panel === 'Settings' && <DeviceSettings studio={studio} />}
        </dialog>
    );
}

interface HomeMenuProps {
    readonly setPanel: (panel: Panel) => void;
    readonly returning: boolean;
    readonly enter: () => void;
    readonly explore: () => void;
}
function HomeMenu({ setPanel, returning, enter, explore }: HomeMenuProps) {
    return (
        <>
            <nav className="home-tools" aria-label="Fjordfall tools">
                <button onClick={() => setPanel('Play together')}>
                    <Users />Play together
                </button>
                <button onClick={() => setPanel('My library')}>
                    <BookOpen />My library
                </button>
                <button aria-label="Settings" onClick={() => setPanel('Settings')}>
                    <Settings />
                </button>
            </nav>
            <section className="home-intro">
                <svg className="summits" viewBox="0 0 124 62" aria-hidden>
                    <path d="M4 56L44 14L64 35L91 7L120 39" fill="none" stroke="currentColor" strokeWidth="10" />
                </svg>
                <h1>Fjordfall</h1>
                <button className="primary" onClick={enter}>
                    {returning
                        ? (
                            <>
                                <Play />Continue
                            </>
                        )
                        : (
                            <>
                                <Pencil />Start drawing
                            </>
                        )}
                </button>
                <button
                    onClick={(event) => {
                        // Give the dialog a return target when a touch user switches to a keyboard.
                        event.currentTarget.focus({ preventScroll: true });
                        setPanel('Choose world');
                    }}
                >
                    <Image />Choose world
                </button>
                <button className="explore" onClick={explore}>
                    <Compass />Explore lagoon
                </button>
            </section>
        </>
    );
}

interface RecentProjectsProps {
    readonly worlds: readonly FjordWorld[];
    readonly current: string;
    readonly locked: boolean;
    readonly open: (id: string) => void;
}

function RecentProjects({ worlds, current, locked, open }: RecentProjectsProps) {
    return (
        <section className="projects" aria-label="Recent projects">
            {worlds.slice(0, 3).map((slot) => {
                const item = slot.objects.at(-1) ?? createObject(slot, 'preview', { x: 0, z: 0 });
                return (
                    <button
                        key={slot.id}
                        disabled={locked && slot.id !== current}
                        aria-label={'Open ' + slot.name}
                        onClick={() => open(slot.id)}
                    >
                        {item.sketch.grid.some(Boolean) ? <Thumbnail item={item} /> : <Image />}
                        <span>{slot.name}</span>
                    </button>
                );
            })}
        </section>
    );
}
