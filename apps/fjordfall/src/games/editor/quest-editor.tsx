import type { WorldObject } from '../../world/fjord-world.ts';
import type { GameDefinition, Objective } from '../game-definition.ts';
import { questWarnings } from './quest.ts';

interface Props {
    readonly objects: readonly WorldObject[];
    readonly game: GameDefinition;
    readonly patch: (change: Partial<GameDefinition>) => void;
}

export function QuestEditor({ objects, game, patch }: Props) {
    const shared = game.objectives.some((goal) => goal.kind === 'Switch' || goal.kind === 'Build');
    const steps = game.objectives.filter((goal) => goal.kind !== 'Hazard');
    const warnings = questWarnings(objects, steps);
    function swap(first: Objective, second: Objective) {
        patch({ objectives: game.objectives.map((goal) => goal === first ? second : goal === second ? first : goal) });
    }
    function speak(step: Objective, dialogue: string) {
        patch({ objectives: game.objectives.map((goal) => goal === step ? { ...step, dialogue } : goal) });
    }
    return (
        <>
            {game.quest && (
                <>
                    {!steps.length && <p>Choose objectives below to add steps.</p>}
                    <ol aria-label="Quest steps" className="quest-steps">
                        {steps.map((step, index) => {
                            const name = objects.find((item) => item.id === step.object)?.name;
                            return (
                                <QuestStep
                                    key={step.object}
                                    step={step}
                                    name={name}
                                    warning={warnings.get(step.object)}
                                    earlier={index > 0}
                                    later={index < steps.length - 1}
                                    move={(direction) => swap(step, steps[index + direction])}
                                    speak={(dialogue) => speak(step, dialogue)}
                                />
                            );
                        })}
                    </ol>
                    <p>
                        Each player follows these steps in order. The last step wins, regardless of score. Hazards stay
                        active.
                    </p>
                </>
            )}
            <label>
                Ordered quest
                <input
                    type="checkbox"
                    checked={!!game.quest}
                    disabled={shared}
                    onChange={() => patch({ quest: !game.quest })}
                />
            </label>
            {shared && <p>Remove Build and Switch objectives to make an ordered quest.</p>}
        </>
    );
}

interface QuestStepProps {
    readonly step: Objective;
    readonly name: string | undefined;
    readonly warning: string | undefined;
    readonly earlier: boolean;
    readonly later: boolean;
    readonly move: (direction: -1 | 1) => void;
    readonly speak: (dialogue: string) => void;
}
function QuestStep({ step, name, warning, earlier, later, move, speak }: QuestStepProps) {
    return (
        <li>
            <strong>{name} · {step.kind}</strong>
            {warning && <p role="alert">{warning}</p>}
            <div className="row">
                <button
                    aria-label={'Move ' + name + ' earlier'}
                    disabled={!earlier}
                    onClick={() => move(-1)}
                >
                    ↑ Earlier
                </button>
                <button
                    aria-label={'Move ' + name + ' later'}
                    disabled={!later}
                    onClick={() => move(1)}
                >
                    ↓ Later
                </button>
            </div>
            <label>
                Dialogue
                <input
                    aria-label={name + ' dialogue'}
                    maxLength={112}
                    placeholder="Use instructions"
                    value={step.dialogue ?? ''}
                    onChange={(e) => speak(e.target.value)}
                />
            </label>
        </li>
    );
}
