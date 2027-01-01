import { resolveReceipt, type Vote } from '../audience/guest-message.ts';
import type { PollScene, ResultScene } from '../show/scene.ts';
import { toVotesText } from '../show/to-votes-text.ts';

interface PhonePollProps {
    readonly poll: PollScene;
    /** What this guest chose, the newest last; it can be from an earlier vote. */
    readonly votes: readonly Vote[];
    readonly isHostInReach: boolean;
    choose(choice: number): void;
}

export function PhonePoll({ poll, votes, isHostInReach, choose }: PhonePollProps) {
    const chosen = votes.findLast(({ pollId }) => pollId === poll.pollId);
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
    readonly votes: readonly Vote[];
}

/** The host counted the last choice that arrived in time, which need not be the last one the guest made. */
export function PhoneResult({ result, votes }: PhoneResultProps) {
    const chosen = votes.findLast(({ pollId }) => pollId === result.pollId);
    const counted = votes.find((vote) => resolveReceipt(vote, result) === 'has');
    const isLateChange = counted !== undefined && chosen?.choice !== counted.choice;
    const toText = (vote: Vote | undefined) => vote && result.choices[vote.choice];
    return (
        <section className="centre poll" aria-live="polite">
            <p>{result.question}</p>
            <h2>{toResultTitle(result, counted?.choice)}</h2>
            {isLateChange && <p>Your change to “{toText(chosen)}” came too late, so “{toText(counted)}” counted.</p>}
            <ul className="totals">
                {result.choices.map((text, index) => (
                    <li key={index} className={index === result.rightChoice ? 'right' : undefined}>
                        <span>
                            {text}
                            {index === counted?.choice && ' (your choice)'}
                            {!counted && index === chosen?.choice && ' (your choice, too late to count)'}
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
