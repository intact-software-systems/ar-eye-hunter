import { rallar } from '@shared-web/browser/rallar.ts';
import { CircleHelp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { AdventureDemo } from './adventure-demo.tsx';
import { achieved, adventures, adventureWorld, type Adventure } from './adventures.ts';
import { palette } from './palette.ts';
import {
    challengeCreation,
    challenges,
    starter
} from './starters.ts';
import './field-guide.css';

const tips = [
    ['Draw', 'Paint the grid or start a challenge. Make 3D opens a private workshop.'],
    ['Create', 'Drag empty space to orbit. Pinch to zoom. Slide two fingers to pan. Press F or double-tap to focus.'],
    ['Build', 'Choose Place in world, then drag to position. Green means it fits. Place adds it to the world.'],
    [
        'Actions',
        'Hold a creation or focus its canvas and press Shift + F10. Choose Paint to colour blocks or Orbit to look around.'
    ],
    [
        'Abilities',
        'Choose an ability and try it. Keep ability saves it to your creation. Advanced rules can link objects.'
    ],
    ['Play', 'Enter world to explore. Use WASD to walk or drag the stick. Drag to look around.']
];
async function progress(keys: readonly string[]) {
    const store = await rallar.data.open<boolean>('learning', {
        dbName: 'fjordfall-learning',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    try {
        for (const key of keys) {
            await store.set(key, true);
        }
        return (await store.getEntries()).filter(([, done]) => done).map(([name]) => name);
    }
    finally {
        await store.close();
    }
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
interface ChallengeTask {
    challenge: typeof challenges[number];
    world: string;
    creation?: string;
}
interface Practice {
    readonly world: string;
    readonly entry: Adventure;
}

function hasCreation(world: FjordWorld, task: ChallengeTask) {
    return world.id === task.world &&
        world.objects.some((item) =>
            item.id === task.creation && item.abilities?.enabled.includes(task.challenge.ability)
        );
}

export function useChallenge(view: StudioView, solo: boolean) {
    const [practice, guide] = useState<Practice>();
    const [task, begin] = useState<ChallengeTask>();
    const [completed, setCompleted] = useState<string[]>([]);
    const [warning, warn] = useState('');
    const waiting = useRef(new Map<string, ChallengeTask | Practice>());
    const loaded = useRef(false);
    const { world, worlds, status } = view;
    const adventure = solo && practice?.world === world.id ? practice.entry : undefined;
    const finished = adventure && achieved(adventure.name, world);
    const learned = finished && completed.includes(adventure.name);
    const challenge = solo && task?.world === world.id ? task.challenge : undefined;
    const creation = challengeCreation(task?.creation, view);
    useEffect(() => {
        if (task && challenge && creation !== task.creation) {
            begin({ ...task, creation });
        }
    }, [task, challenge, creation, begin]);
    const placed = !!(task && challenge && hasCreation(world, task));
    const done = placed && challenge && completed.includes(challenge.name);
    useEffect(() => {
        if (placed && task?.creation && !done) {
            waiting.current.set(task.creation, task);
        }
        if (practice && finished && !learned) {
            waiting.current.set(practice.world, practice);
        }
    }, [task, placed, done, practice, finished, learned]);
    useEffect(() => {
        const keys = new Set<string>();
        // Dismissing a hint or entering Play must not discard credit waiting on the world save.
        if (solo && status === 'Saved') {
            for (const [id, candidate] of waiting.current) {
                const saved = worlds.find((slot) => slot.id === candidate.world);
                if (
                    saved &&
                    ('entry' in candidate ? achieved(candidate.entry.name, saved) : hasCreation(saved, candidate))
                ) {
                    keys.add('entry' in candidate ? candidate.entry.name : candidate.challenge.name);
                    waiting.current.delete(id);
                }
                else if (candidate.world === world.id && worlds.includes(world)) {
                    // The placement was undone before the final save.
                    waiting.current.delete(id);
                }
            }
        }
        if (loaded.current && !keys.size) {
            return;
        }
        loaded.current = true;
        void progress([...keys]).then((names) => {
            setCompleted((previous) => [...new Set([...previous, ...names])]);
        }).catch(() => {
            warn('Progress is unavailable on this device. You can still practise.');
        });
    }, [world, worlds, status, solo, practice, finished, learned]);
    return { begin, challenge, placed, done, completed, warning, adventure, guide, learned };
}
export function FieldGuide(
    { studio, challengeState }: { studio: Studio; challengeState: ReturnType<typeof useChallenge>; }
) {
    const [visible, setVisible] = useState(false);
    const guide = useRef<HTMLDialogElement>(null);
    const [search, find] = useState('');
    const [step, tour] = useState<number>();
    const { begin, challenge, placed, done, completed, warning, adventure, learned } = challengeState;
    const { mode, world, draft, editing, pending, status, draftSaving, worlds } = studio.snapshot();
    function open() {
        find('');
        tour(undefined);
        setVisible(true);
        guide.current?.showModal();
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
    function matches(text: string) {
        return text.toLowerCase().includes(search.toLowerCase().trim());
    }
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
        guide.current?.close();
    }
    async function startAdventure(entry: Adventure) {
        const project = adventureWorld(entry.name, studio.nextId(), worlds);
        guide.current?.close();
        await studio.files.switchWorld(project);
        if (studio.snapshot().world.id !== project.id) {
            return;
        }
        begin(undefined);
        challengeState.guide({ world: project.id, entry });
        if (entry.name !== 'Fish') {
            studio.mode('Build');
        }
    }
    const locked = !!studio.room || !!draft || !!editing || !!pending;
    const hint = placed ? 'Saving progress…' : mode === 'Draw'
        ? 'Choose Make 3D'
        : pending
        ? 'Choose Place'
        : draft?.abilities?.enabled.includes(challenge?.ability ?? 'Float')
        ? 'Place in world'
        : 'Abilities → ' + challenge?.ability + ' → Keep ability';
    return (
        <>
            <button className="help-button" aria-label="Help" title="Help (?)" onClick={open}>
                <CircleHelp />
            </button>
            {adventure && (
                <button
                    className="challenge"
                    onClick={() => challengeState.guide(undefined)}
                    title="Dismiss adventure"
                >
                    {adventure.name}
                    {learned
                        ? ' complete'
                        : ' · ' + (adventure.name === 'Fish' && mode === 'Create'
                            ? 'Bring to life → Swim → This world'
                            : adventure.steps)}
                </button>
            )}
            {challenge && (
                <button className="challenge" onClick={() => begin(undefined)} title="Dismiss challenge">
                    {done ? challenge.name + ' complete' : challenge.name + ' · ' + hint}
                </button>
            )}
            <dialog className="field-guide" aria-label="Field guide" ref={guide} onClose={() => setVisible(false)}>
                <div className="row">
                    <h2>Field guide</h2>
                    <button onClick={() => guide.current?.close()}>Close guide</button>
                </div>
                {warning && <p>{warning}</p>}
                {step !== undefined
                    ? (
                        <section>
                            <small>Tour · {step + 1} of 3</small>
                            <h3>{tips[step][0]}</h3>
                            <p>{tips[step][1]}</p>
                            <div className="row">
                                <button onClick={() => guide.current?.close()}>Skip tour</button>
                                <button className="primary" onClick={() => tour(step === 2 ? undefined : step + 1)}>
                                    {step === 2 ? 'Finish' : 'Next'}
                                </button>
                            </div>
                        </section>
                    )
                    : (
                        <>
                            <input
                                aria-label="Search help"
                                type="search"
                                placeholder="Search controls and challenges"
                                value={search}
                                onChange={(event) => find(event.target.value)}
                            />
                            <button onClick={() => tour(0)}>Play quick tour</button>
                            {locked && (
                                <small>Start challenges in a solo world after placing your current creation.</small>
                            )}
                            {visible &&
                                adventures.filter((entry) => matches(entry.name + ' ' + entry.goal + ' ' + entry.steps))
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
                                                <button
                                                    disabled={locked || draftSaving || status !== 'Saved'}
                                                    onClick={() => startAdventure(entry)}
                                                >
                                                    Start {entry.name.toLowerCase()}
                                                </button>
                                            </div>
                                        </article>
                                    ))}
                            {visible &&
                                challenges.filter((entry) =>
                                    matches([entry.name, entry.ability, entry.objective].join(' '))
                                ).map((entry) => (
                                    <article key={entry.name}>
                                        <Illustration entry={entry} />
                                        <div>
                                            <strong>
                                                {entry.name}
                                                {completed.includes(entry.name) ? ' complete' : ''}
                                            </strong>
                                            <p>{entry.objective}</p>
                                            <p>Make 3D · Add {entry.ability} · Place</p>
                                            <button
                                                disabled={locked}
                                                onClick={() => start(entry)}
                                            >
                                                Start {entry.name.toLowerCase()}
                                            </button>
                                        </div>
                                    </article>
                                ))}
                            {tips.filter((tip) => matches(tip.join(' '))).map(([name, body]) => (
                                <section key={name}>
                                    <strong>{name}</strong>
                                    <p>{body}</p>
                                    {name === 'Create' && (
                                        <div aria-label="Two fingers moving apart" className="pinch-demo">
                                            <i />
                                            <i />
                                        </div>
                                    )}
                                </section>
                            ))}
                            <small>Press ? to reopen this guide.</small>
                        </>
                    )}
            </dialog>
        </>
    );
}
