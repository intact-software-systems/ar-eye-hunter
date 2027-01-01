import type { PollScene, ResultScene } from '../../show/scene.ts';

interface PollAnswersProps {
    readonly scene: PollScene | ResultScene;
    readonly rightChoice: number | null;
}

/** For the host, who faces the audience and not the big screen; only this page marks the right answer during the vote. */
export function PollAnswers({ scene, rightChoice }: PollAnswersProps) {
    return (
        <ul className="poll-answers" aria-label="The answers">
            {scene.choices.map((text, choice) => (
                <li key={choice} className={choice === rightChoice ? 'right' : undefined}>
                    <span title={text}>{choice === rightChoice && '✓\u00a0'}{text}</span>
                    {scene.kind === 'result' && <span>{scene.totals[choice]}</span>}
                </li>
            ))}
        </ul>
    );
}
