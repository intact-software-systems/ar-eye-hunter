import { Play } from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { AdventureEditor } from '../outcomes/adventure-editor.tsx';

import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import type { StudioMode } from '../../world/studio-view.ts';
import type { Studio } from '../../world/studio.ts';
import { Adventures } from '../adventures.tsx';
import type { GameDefinition } from '../game-definition.ts';
import { makeShellRace } from '../playground.ts';
import { StoryBoard } from '../story/story-board.tsx';
import { instantiate, templates } from '../templates.ts';
import { ObjectiveEditor } from './objective-editor.tsx';
import { QuestEditor } from './quest-editor.tsx';

interface GameSettingsProps {
    readonly game: GameDefinition;
    readonly patch: (edit: Partial<GameDefinition>) => void;
}

interface EditGameProps {
    readonly studio: Studio;
    readonly game: GameDefinition;
    readonly showTemplates: () => void;
    readonly close: () => void;
}
export function GameEditor(
    { studio, close }: { readonly studio: Studio; readonly close: () => void; }
) {
    const { world } = studio.snapshot();
    const race = makeShellRace(world);
    const [story, showStory] = useState(false);
    const [adventure, editAdventure] = useState(false);
    const templatesStart = useRef<HTMLButtonElement>(null);
    const raceButton = useRef<HTMLButtonElement>(null);
    const [course, replaceCourse] = useState(0);
    useLayoutEffect(() => {
        if (course && raceButton.current) {
            raceButton.current.scrollIntoView({ block: 'center' });
            raceButton.current.focus({ preventScroll: true });
        }
    }, [course]);
    if (adventure) {
        return <AdventureEditor key={world.id} studio={studio} close={() => editAdventure(false)} />;
    }
    if (story) {
        return <StoryBoard key={world.id} studio={studio} close={() => showStory(false)} />;
    }
    function choose(name: typeof templates[number]) {
        if (
            (world.objects.length || world.terrain || world.game) && !window.confirm(
                'Replace the landscape, creations and game with ' + name + '? Your drawing stays.'
            )
        ) {
            return;
        }
        if (studio.commit(instantiate(world, name))) {
            replaceCourse(course + 1);
        }
    }
    return (
        <>
            {world.game && (
                <EditGame
                    key={course}
                    close={close}
                    studio={studio}
                    game={world.game}
                    showTemplates={() => {
                        templatesStart.current?.scrollIntoView({ block: 'start' });
                        templatesStart.current?.focus({ preventScroll: true });
                    }}
                />
            )}
            <h2>{world.game ? 'Templates' : 'Games'}</h2>
            <div className="game-grid">
                {!studio.room && <button onClick={() => showStory(true)}>My story</button>}
                {!studio.room && <button onClick={() => editAdventure(true)}>Open adventures</button>}
                <Adventures studio={studio} />
                <button onClick={close}>Done</button>
            </div>
            <CourseTemplates {...{ race, raceButton, studio, world, templatesStart, choose }} />
        </>
    );
}

function NewGame({ studio }: { readonly studio: Studio; }) {
    const { world } = studio.snapshot();
    return (
        <button
            onClick={() =>
                studio.commit({
                    ...world,
                    game: {
                        seconds: 90,
                        goal: 30,
                        instructions: 'Collect points',
                        teams: false,
                        objectives: [],
                        spawn: { x: 0, z: 10 }
                    }
                })}
        >
            Create game
        </button>
    );
}
function GameSettings({ game, patch }: GameSettingsProps) {
    return (
        <>
            <label>
                Instructions<input
                    maxLength={180}
                    value={game.instructions}
                    onChange={(e) => patch({ instructions: e.target.value })}
                />
            </label>
            <label>
                Time limit<input
                    type="number"
                    min={0}
                    max={3600}
                    value={game.seconds}
                    onChange={(e) => patch({ seconds: Number(e.target.value) })}
                />
            </label>
            <label className="game-rounds">
                Rounds<select
                    value={game.rounds ?? 1}
                    onChange={(e) => patch({ rounds: Number(e.target.value) })}
                >
                    {Array.from({ length: 9 }, (_, i) => <option key={i}>{i + 1}</option>)}
                </select>
            </label>
            {(game.rounds ?? 1) > 1 && (
                <p>Take a three-second break between rounds. The highest total score wins the series.</p>
            )}
            <label>
                Winning score<input
                    type="number"
                    disabled={!!game.quest}
                    value={game.goal}
                    onChange={(e) => patch({ goal: Number(e.target.value) })}
                />
            </label>
            <label>
                Team scores<input
                    type="checkbox"
                    checked={game.teams}
                    onChange={() => patch({ teams: !game.teams })}
                />
            </label>
        </>
    );
}
function EditGame({ studio, game, showTemplates, close }: EditGameProps) {
    const { world, mode } = studio.snapshot();
    const { heading, edited } = useCourseFocus(mode);
    function patch(edit: Partial<GameDefinition>) {
        studio.commit({ ...world, game: { ...game, ...edit } });
    }
    return (
        <section
            className="course"
            aria-label="Current course"
            onChangeCapture={(event) => {
                if (event.target instanceof HTMLElement) {
                    edited.current = event.target;
                }
            }}
            onClickCapture={(event) => {
                if (event.target instanceof HTMLButtonElement && event.target.closest('li')) {
                    edited.current = event.target;
                }
            }}
        >
            <div className="row">
                <h2 tabIndex={-1} ref={heading}>
                    {world.name} · {game.objectives.length} {game.objectives.length === 1 ? 'objective' : 'objectives'}
                </h2>
                <button onClick={showTemplates}>Templates</button>
            </div>
            {!studio.room && (
                <button className="primary test-game" onClick={() => studio.testGame()}>
                    <Play />Test game
                </button>
            )}
            {game.outcome ? <p>{game.outcome} · Choose Open adventures to remix.</p> : (
                <>
                    <CourseObjectives objects={world.objects} game={game} patch={patch} />
                    <GameSettings game={game} patch={patch} />
                    {!game.quest && <p>Zero disables a limit. Checkpoints follow the order you assign them.</p>}
                    <Spawn terrain={!!world.terrain} game={game} patch={patch} />
                </>
            )}
            <button
                onClick={() => {
                    const { game: removed, ...free } = world;
                    if (studio.commit(free)) {
                        close();
                    }
                }}
            >
                Free play
            </button>
        </section>
    );
}

function useCourseFocus(mode: StudioMode) {
    const heading = useRef<HTMLHeadingElement>(null);
    const edited = useRef<HTMLElement | null>(null);
    useLayoutEffect(() => {
        if (mode !== 'Build') {
            return;
        }
        const control = edited.current;
        if (!control?.isConnected) {
            heading.current?.scrollIntoView({ block: 'start' });
            heading.current?.focus({ preventScroll: true });
            return;
        }
        const target = control.matches(':disabled') ? control.closest('li')?.querySelector('button:enabled') : control;
        if (target instanceof HTMLElement) {
            target.scrollIntoView({ block: 'center' });
            target.focus({ preventScroll: true });
        }
    }, [mode]);

    return { heading, edited };
}

function CourseObjectives({ objects, game, patch }: GameSettingsProps & { readonly objects: readonly WorldObject[]; }) {
    return (
        <>
            <QuestEditor game={game} objects={objects} patch={patch} />
            {game.objectives.some((goal) => goal.kind === 'Build') && (
                <p>
                    Each build site starts as a low marker. Walk onto it with the matching item to raise it. Finish
                    every site together to win. Leave Item empty to build without supplies.
                </p>
            )}
            {objects.map((item) => (
                <ObjectiveEditor
                    key={item.id}
                    item={item}
                    objects={objects}
                    goals={game.objectives}
                    quest={!!game.quest}
                    update={(objectives) => patch({ objectives })}
                />
            ))}
        </>
    );
}

function Spawn({ terrain, game, patch }: GameSettingsProps & { readonly terrain: boolean; }) {
    return (
        <>
            {terrain && (
                <label>
                    Walk on the seabed<input
                        type="checkbox"
                        checked={!!game.diving}
                        onChange={() => patch({ diving: !game.diving })}
                    />
                </label>
            )}
            {(['x', 'z'] as const).map((axis) => (
                <label key={axis}>
                    Spawn {axis}
                    <input
                        type="number"
                        value={game.spawn[axis]}
                        onChange={(e) => patch({ spawn: { ...game.spawn, [axis]: Number(e.target.value) } })}
                    />
                </label>
            ))}
        </>
    );
}

interface CourseTemplatesProps {
    readonly race: ReturnType<typeof makeShellRace>;
    readonly raceButton: React.RefObject<HTMLButtonElement | null>;
    readonly templatesStart: React.RefObject<HTMLButtonElement | null>;
    readonly studio: Studio;
    readonly world: FjordWorld;
    readonly choose: (name: typeof templates[number]) => void;
}
function CourseTemplates({ race, raceButton, studio, world, templatesStart, choose }: CourseTemplatesProps) {
    return (
        <>
            {race && (
                <>
                    <button ref={raceButton} className="primary" onClick={() => studio.commit(race)}>
                        Make shell race
                    </button>
                    <small>Race on this island with your drawings. Free play removes the race.</small>
                </>
            )}
            <p>
                {world.game
                    ? 'Choose a template to replace this course.'
                    : 'Pick an editable course, or give your own creations objectives.'}
            </p>
            <div className="game-grid">
                {templates.map((name) => (
                    <button
                        ref={name === templates[0] ? templatesStart : undefined}
                        key={name}
                        onClick={() => choose(name)}
                    >
                        {name}
                    </button>
                ))}
            </div>
            {!world.game && <NewGame studio={studio} />}
        </>
    );
}
