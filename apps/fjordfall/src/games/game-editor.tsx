import { useState } from 'react';
import type { Studio } from '../world/studio.ts';
import type { GameDefinition } from './game-definition.ts';
import { ObjectiveEditor } from './objective-editor.tsx';
import { QuestEditor } from './quest-editor.tsx';
import { instantiate, templates } from './templates.ts';

export function GameEditor({ studio }: { studio: Studio; }) {
    const { world } = studio.snapshot();
    const [open, toggle] = useState(false);
    const game = world.game;
    function patch(edit: Partial<GameDefinition>) {
        if (game) {
            studio.commit({ ...world, game: { ...game, ...edit } });
        }
    }
    if (!open) {
        return <button onClick={() => toggle(true)}>Games</button>;
    }
    return (
        <>
            <div className="row">
                <h2>Games</h2>
                <button onClick={() => toggle(false)}>Done</button>
            </div>
            <p>Pick an editable course, or give your own creations objectives.</p>
            <div className="game-grid">
                {templates.map((name) => (
                    <button
                        key={name}
                        onClick={() => {
                            if (
                                (!world.objects.length && !world.terrain && !game) ||
                                window.confirm(
                                    'Replace the landscape, creations and game with ' + name + '? Your drawing stays.'
                                )
                            ) {
                                studio.commit(instantiate(world, name));
                            }
                        }}
                    >
                        {name}
                    </button>
                ))}
            </div>
            {!game
                ? (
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
                )
                : (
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
                        {world.terrain && (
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
                                    onChange={(e) =>
                                        patch({ spawn: { ...game.spawn, [axis]: Number(e.target.value) } })}
                                />
                            </label>
                        ))}
                        <QuestEditor game={game} objects={world.objects} patch={patch} />
                        {!game.quest && <p>Zero disables a limit. Checkpoints follow the order you assign them.</p>}
                        {game.objectives.some((goal) => goal.kind === 'Build') && (
                            <p>
                                Each build site starts as a low marker. Walk onto it with the matching item to raise it.
                                Finish every site together to win. Leave Item empty to build without supplies.
                            </p>
                        )}
                        {world.objects.map((item) => (
                            <ObjectiveEditor
                                key={item.id}
                                item={item}
                                objects={world.objects}
                                goals={game.objectives}
                                quest={!!game.quest}
                                update={(objectives) => patch({ objectives })}
                            />
                        ))}
                        <button
                            onClick={() => {
                                const { game: removed, ...free } = world;
                                studio.commit(free);
                            }}
                        >
                            Free play
                        </button>
                    </>
                )}
        </>
    );
}
