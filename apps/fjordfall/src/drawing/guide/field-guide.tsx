import { CircleHelp } from 'lucide-react';
import {
    useEffect,
    useRef,
    useState
} from 'react';

import { ModelPreview } from '../../controls/trick-stage.tsx';
import { createObject, createWorld } from '../../world/fjord-world.ts';
import type { StudioView } from '../../world/studio-view.ts';
import type { Studio } from '../../world/studio.ts';
import { createTrout } from '../create-trout.ts';
import { palette } from '../palette.ts';
import { AdventureDemo } from './adventure-demo.tsx';
import {
    adventures,
    adventureWorld,
    type Adventure
} from './adventures.ts';
import { ChallengeHints } from './challenge-hints.tsx';
import {
    challenges,
    starter
} from './starters.ts';
import type { useChallenge } from './use-challenge.ts';
import './field-guide.css';

const tips = [
    ['Draw', 'Paint the grid or start a challenge. Make 3D opens a private workshop.'],
    [
        'Create 3D',
        'Choose Shape → Polish 3D to round a drawing. Drag empty space to orbit. Pinch to zoom. Slide two fingers to pan. Press F or double-tap to focus.'
    ],
    [
        'Build',
        'Choose Bring into my world. Drag to a spot, then Keep here. Wait for Saved. In shared worlds use Place.'
    ],
    [
        'Context menu',
        'Hold a creation or focus its canvas and press Shift + F10. Choose Paint to colour blocks or Orbit to look around.'
    ],
    [
        'Abilities',
        'In Create, open Moves → Abilities. Try one, then choose Keep ability. Advanced rules can link objects.'
    ],
    ['Play', 'Tap Play to explore. Use WASD to walk or drag the stick. Drag to look around.'],
    ['Worlds', 'Choose Worlds in the top bar for saved worlds, My library and Settings.'],
    ['Friends', 'Choose Bring to life → Make a friend. Use the paw in Play for tricks and Decorate house.'],
    ['Postcards', 'In Play, open the menu → Photo mode → Save to album. Find Postcards in My library.']
];
const toolTips = {
    Pencil: 'Tap a square on the grid or drag to draw a line.',
    Brush: 'Drag across the grid to paint a wide stroke.',
    Eraser: 'Drag across the squares you want to clear.',
    Fill: 'Tap inside an outline to fill it with your colour.',
    Line: 'Drag from one end of the line to the other.',
    Ellipse: 'Drag across the grid to stretch an oval.',
    Rectangle: 'Drag from one corner to the opposite corner.',
    Paint: 'Pick a colour and tap a face on your model.',
    Orbit: 'Drag empty space to look around your creation.',
    Pan: 'Drag to slide the view sideways or up and down.',
    Camera: 'Pick a view to see your creation from another side.',
    Move: 'Drag your creation to a new spot.',
    Add: 'Tap a face to add a block there.',
    Remove: 'Tap a block to take it away.',
    Place: 'Drag to move your creation. Tap a creation to stack them.'
};

function ToolHint({ view }: { readonly view: StudioView; }) {
    const [dismissed, dismiss] = useState(false);
    if (dismissed) {
        return;
    }
    const tool = view.mode === 'Draw' ? view.drawTool : view.pending ? 'Place' : view.tool;
    return (
        <section aria-label="Tool hint">
            <strong>{tool}</strong>
            <p>{toolTips[tool]}</p>
            <button onClick={() => dismiss(true)}>Dismiss hint</button>
        </section>
    );
}

function Illustration({ entry }: { entry: typeof challenges[number]; }) {
    const { grid } = starter(entry.rows);
    return (
        <svg width="80" height="74" viewBox="0 0 64 64" role="img" aria-label={entry.name + ' demonstration'}>
            {entry.ability === 'Follow' && (
                <path className="guide-walker" fill="white" d="M53 22h6v6h-6zM52 29h8v10h-8z" />
            )}
            <g data-ability={entry.ability}>
                {grid.map((ink, i) =>
                    ink
                        ? (
                            <rect
                                key={i}
                                fill={palette[ink - 1].colour}
                                x={i % 64}
                                y={Math.floor(i / 64)}
                                width="1.08"
                                height="1.08"
                            />
                        )
                        : null
                )}
            </g>
        </svg>
    );
}
interface GuideProps {
    readonly studio: Studio;
    readonly challengeState: ReturnType<typeof useChallenge>;
}

export function FieldGuide({ studio, challengeState }: GuideProps) {
    const [visible, setVisible] = useState(false);
    const guide = useRef<HTMLDialogElement>(null);
    function close() {
        guide.current?.close();
    }
    function open() {
        setVisible(true);
        guide.current?.showModal();
        guide.current?.scrollTo(0, 0);
    }
    useEffect(() => {
        function help(event: KeyboardEvent) {
            if (
                event.key === '?' && !document.querySelector('dialog[open]') &&
                !(event.target instanceof HTMLElement &&
                    event.target.closest('input,select,textarea,[contenteditable]'))
            ) {
                open();
            }
        }
        window.addEventListener('keydown', help);
        return () => window.removeEventListener('keydown', help);
    }, []);
    return (
        <>
            <button
                className="help-button"
                aria-label="Guide"
                title="Guide (?)"
                onClick={(event) => {
                    event.currentTarget.focus();
                    open();
                }}
            >
                <CircleHelp />
                <span>Guide</span>
            </button>
            <ChallengeHints studio={studio} challengeState={challengeState} />
            <dialog className="field-guide" aria-label="Field guide" ref={guide} onClose={() => setVisible(false)}>
                <div className="row">
                    <h2>Field guide</h2>
                    <button onClick={close}>Close guide</button>
                </div>
                {challengeState.warning && <p>{challengeState.warning}</p>}
                {visible && <GuideContents studio={studio} challengeState={challengeState} close={close} />}
            </dialog>
        </>
    );
}
interface ContentsProps extends GuideProps {
    readonly close: () => void;
}
function GuideContents({ studio, challengeState, close }: ContentsProps) {
    const [search, find] = useState('');
    const [step, tour] = useState<number>();
    function matches(text: string) {
        return text.toLowerCase().includes(search.trim().toLowerCase());
    }
    if (step !== undefined) {
        return (
            <section>
                <small>Tour · {step + 1} of 3</small>
                <h3>{tips[step][0]}</h3>
                <p>{tips[step][1]}</p>
                {step === 1 && <OrbitPractice />}
                <div className="row">
                    <button onClick={close}>Skip tour</button>
                    <button className="primary" onClick={() => tour(step === 2 ? undefined : step + 1)}>
                        {step === 2 ? 'Finish' : 'Next'}
                    </button>
                </div>
            </section>
        );
    }
    const searching = !!search.trim();
    const matchingTips = tips.filter((tip) => matches(tip.join(' ')))
        .sort(([first], [second]) => Number(matches(second)) - Number(matches(first)));
    const instructions = matchingTips.map(([name, body]) => (
        <section key={name}>
            <strong>{name}</strong>
            <p>{body}</p>
            {name === 'Create 3D' && (
                <div aria-label="Two fingers moving apart" className="pinch-demo">
                    <i />
                    <i />
                </div>
            )}
        </section>
    ));
    const hasActivities = challenges.some((c) => matches([c.name, c.ability, c.objective].join(' '))) ||
        adventures.some((a) => matches([a.name, a.goal, a.steps].join(' ')));
    return (
        <>
            {!searching && <ToolHint view={studio.snapshot()} />}
            <input
                aria-label="Search help"
                type="search"
                placeholder="Search controls and challenges"
                value={search}
                onChange={(event) => find(event.target.value)}
            />
            {!searching && <button onClick={() => tour(0)}>Play quick tour</button>}
            {!matchingTips.length && !hasActivities && <p role="status">No matches. Try Worlds, Draw or Friends.</p>}
            {searching && instructions}
            {hasActivities && (
                <GuideChallenges studio={studio} challengeState={challengeState} close={close} matches={matches} />
            )}
            {!searching && instructions}
            <small>Press ? to reopen this guide.</small>
        </>
    );
}
interface ChallengeListProps extends ContentsProps {
    readonly matches: (text: string) => boolean;
}
function GuideChallenges({ studio, challengeState, close, matches }: ChallengeListProps) {
    const { begin, completed } = challengeState;
    const { world, draft, editing, pending, status, draftSaving } = studio.snapshot();
    function start(entry: typeof challenges[number]) {
        if (world.sketch.grid.some(Boolean) && !window.confirm('Replace the drawing? Undo restores it.')) {
            return;
        }
        studio.mode('Draw');
        if (!studio.paint(starter(entry.rows))) {
            return;
        }
        challengeState.guide(undefined);
        begin({ challenge: entry, world: world.id });
        close();
    }
    const locked = !!studio.room || !!draft || !!editing || !!pending;
    return (
        <>
            {locked && <small>Start challenges in a solo world after placing your current creation.</small>}
            <AdventureList
                matches={matches}
                completed={completed}
                disabled={locked || draftSaving || status !== 'Saved'}
                studio={studio}
                challengeState={challengeState}
                close={close}
            />
            {challenges.filter((entry) => matches([entry.name, entry.ability, entry.objective].join(' '))).map((
                entry
            ) => (
                <article key={entry.name}>
                    <Illustration entry={entry} />
                    <div>
                        <strong>
                            {entry.name}
                            {completed.includes(entry.name) ? ' complete' : ''}
                        </strong>
                        <p>{entry.objective}</p>
                        <p>
                            Make 3D · Moves → Abilities · {entry.ability} · Keep ability · Bring into my world
                        </p>
                        <button
                            disabled={locked}
                            onClick={() => start(entry)}
                        >
                            Start {entry.name.toLowerCase()}
                        </button>
                    </div>
                </article>
            ))}
        </>
    );
}
interface AdventureListProps extends ContentsProps {
    readonly matches: (text: string) => boolean;
    readonly completed: readonly string[];
    readonly disabled: boolean;
}
function AdventureList({ matches, completed, disabled, studio, challengeState, close }: AdventureListProps) {
    async function start(entry: Adventure) {
        const project = adventureWorld(entry.name, studio.nextId(), studio.snapshot().worlds);
        close();
        await studio.files.switchWorld(project);
        if (studio.snapshot().world.id !== project.id) {
            return;
        }
        challengeState.begin(undefined);
        challengeState.guide({ world: project.id, entry });
        if (entry.name !== 'Fish') {
            studio.mode('Build');
        }
    }
    return adventures.filter((entry) => matches(entry.name + ' ' + entry.goal + ' ' + entry.steps))
        .sort((a, b) => Number(matches(b.name)) - Number(matches(a.name)))
        .map((entry) => (
            <article key={entry.name}>
                <AdventureDemo name={entry.name} />
                <div>
                    <strong>
                        {entry.name}
                        {completed.includes(entry.name) ? ' complete' : ''}
                    </strong>
                    <p>{entry.goal}</p>
                    <p>{entry.steps}</p>
                    <small>Opens a new world.</small>
                    {entry.name === 'Collaboration' && (
                        <p>Hosting needs an account. Only share the code with friends.</p>
                    )}
                    <button
                        disabled={disabled}
                        onClick={() => start(entry)}
                    >
                        Start {entry.name.toLowerCase()}
                    </button>
                </div>
            </article>
        ));
}

function OrbitPractice() {
    const [drawing] = useState(() =>
        createObject({ ...createWorld('tour'), sketch: createTrout() }, 'trout', { x: 0, z: 0 })
    );
    const [yaw, turn] = useState(0);
    const drag = useRef<{ pointer: number; x: number; start: number; } | undefined>(undefined);
    return (
        <>
            <div
                className="orbit-practice"
                onPointerDown={(event) => {
                    if (!event.isPrimary || event.button !== 0) {
                        return;
                    }
                    event.currentTarget.setPointerCapture(event.pointerId);
                    drag.current = { pointer: event.pointerId, x: event.clientX, start: yaw };
                }}
                onPointerMove={(event) => {
                    const held = drag.current;
                    if (held?.pointer === event.pointerId) {
                        turn(held.start + (event.clientX - held.x) * Math.PI / event.currentTarget.clientWidth);
                    }
                }}
                onLostPointerCapture={() => {
                    drag.current = undefined;
                }}
            >
                <ModelPreview drawing={drawing} level={1} paused label="Practice trout" yaw={yaw} />
            </div>
            <div className="row">
                <small>Drag to turn</small>
                <button onClick={() => turn(yaw + Math.PI / 4)}>Turn trout</button>
            </div>
        </>
    );
}
