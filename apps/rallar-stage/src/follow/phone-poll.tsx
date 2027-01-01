import { resolveReceipt, type Vote } from '../audience/guest-message.ts';
import type { PollScene, ResultScene } from '../show/scene.ts';
import { toVotesText } from '../show/to-votes-text.ts';

interface PhonePollProps {
    readonly poll: PollScene;
    /** What this guest chose last, also in an earlier vote. */
    readonly vote: Vote | undefined;
    readonly isHostInReach: boolean;
    choose(choice: number): void;
}

export function PhonePoll({ poll, vote, isHostInReach, choose }: PhonePollProps) {
    const chosen = vote?.pollId === poll.pollId ? vote : undefined;
    return (
        <section className="centre poll" aria-labelledby="poll-question">
            <h2 id="poll-question">{poll.question}</h2>
            <div className="choices">
                {poll.choices.map((text, choice) => (
                    <button
                        key={choice}
                        type="button"
                        className="choice"
                        aria-pressed={chosen?.choice === choice}
                        onClick={() => choose(choice)}
                    >
                        {text}
                    </button>
                ))}
            </div>
            <p role="status">{toVoteStatus(chosen && resolveReceipt(chosen, poll), isHostInReach)}</p>
        </section>
    );
}

function toVoteStatus(receipt: ReturnType<typeof resolveReceipt>, isHostInReach: boolean): string {
    switch (receipt) {
        case 'has':
            return 'Your vote is in. You can change it until the result comes.';
        case 'missing':
            return isHostInReach
                ? 'Sending your vote…'
                : 'This phone keeps your vote and sends it as soon as the host is in reach.';
        default:
            return 'Only the host’s page gets your vote.';
    }
}

interface PhoneResultProps {
    readonly result: ResultScene;
    readonly vote: Vote | undefined;
}

export function PhoneResult({ result, vote }: PhoneResultProps) {
    const choice = vote?.pollId === result.pollId ? vote.choice : undefined;
    const isCounted = vote !== undefined && result.receivedIds.includes(vote.id);
    return (
        <section className="centre poll" aria-live="polite">
            <p>{result.question}</p>
            <h2>{toResultTitle(result, isCounted ? choice : undefined)}</h2>
            <ul className="totals">
                {result.choices.map((text, index) => (
                    <li key={index} className={index === result.rightChoice ? 'right' : undefined}>
                        <span>
                            {text}
                            {index === choice && (isCounted ? ' (your choice)' : ' (your choice, too late to count)')}
                        </span>
                        <span>{toVotesText(result.totals[index]!)}</span>
                    </li>
                ))}
            </ul>
        </section>
    );
}

function toResultTitle({ choices, rightChoice }: ResultScene, choice: number | undefined): string {
    if (rightChoice === null) {
        return 'The result';
    }
    const answer = choices[rightChoice];
    return choice === rightChoice ? `${answer}. You got it!` : `The answer is ${answer}`;
}
