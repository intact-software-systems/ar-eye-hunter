import { useState } from 'react';

import {
    letters,
    type Letter,
    type TriviaQuestion,
    type TriviaReveal,
    type TriviaStanding
} from '../trivia.ts';

interface TriviaRoundProps {
    readonly question: TriviaQuestion;
    readonly position: number;
    readonly total: number;
    readonly phase:
        | { readonly kind: 'open'; readonly timer: string; }
        | { readonly kind: 'reveal'; readonly reveal: TriviaReveal; readonly standings: readonly TriviaStanding[]; };
    readonly audience:
        | { readonly kind: 'screen'; }
        | {
            readonly kind: 'phone';
            readonly answer: Letter | undefined;
            readonly disabled: boolean;
            readonly onConfirm: (letter: Letter) => void;
        };
}

export function TriviaRound({ question, position, total, phase, audience }: TriviaRoundProps) {
    return (
        <main className={audience.kind}>
            <header>
                <strong>
                    <span aria-hidden="true">✦</span> Trivia
                </strong>
                <span>Question {position} of {total}</span>
                <b>{phase.kind === 'open' ? phase.timer : 'Reveal'}</b>
            </header>
            <h1>{question.prompt}</h1>
            {phase.kind === 'reveal'
                ? <RoundResults question={question} audience={audience} phase={phase} />
                : audience.kind === 'phone'
                ? <PhoneChoices question={question} audience={audience} />
                : (
                    <ul aria-label="Choices">
                        {letters.map((letter) => (
                            <li key={letter}>
                                <b>{letter}</b> {question.choices[letter]}
                            </li>
                        ))}
                    </ul>
                )}
        </main>
    );
}

interface PhoneChoicesProps {
    readonly question: TriviaQuestion;
    readonly audience: Extract<TriviaRoundProps['audience'], { kind: 'phone'; }>;
}

function PhoneChoices({ question, audience }: PhoneChoicesProps) {
    const [selected, setSelected] = useState<Letter>();
    const { answer, onConfirm } = audience;
    return (
        <>
            <fieldset disabled={answer !== undefined || audience.disabled}>
                <legend>Pick one answer</legend>
                {letters.map((letter) => (
                    <label key={letter}>
                        <b>{letter}</b> {question.choices[letter]}
                        <input
                            type="radio"
                            name="choice"
                            checked={(answer ?? selected) === letter}
                            onChange={() => setSelected(letter)}
                        />
                    </label>
                ))}
            </fieldset>
            {answer
                ? <p role="status">Answer received · {answer} {question.choices[answer]}</p>
                : (
                    <button
                        className="confirm"
                        disabled={!selected || audience.disabled}
                        onClick={() => selected && onConfirm(selected)}
                    >
                        Confirm answer
                    </button>
                )}
        </>
    );
}

interface RoundResultsProps {
    readonly question: TriviaQuestion;
    readonly audience: TriviaRoundProps['audience'];
    readonly phase: Extract<TriviaRoundProps['phase'], { kind: 'reveal'; }>;
}

function RoundResults({ question, audience, phase }: RoundResultsProps) {
    return (
        <>
            <div className="solution">
                <h2>Correct answer · {phase.reveal.correct} {question.choices[phase.reveal.correct]}</h2>
                <p>{phase.reveal.explanation}</p>
                {audience.kind === 'phone' && (
                    <strong>
                        {audience.answer
                            ? `Your answer · ${audience.answer} ${question.choices[audience.answer]}`
                            : 'No answer'}
                    </strong>
                )}
            </div>
            <h2>Standings</h2>
            <ol aria-label="Standings">
                {phase.standings.map(({ alias, rank, points }) => (
                    <li key={alias}>
                        <b>#{rank}</b> {alias}
                        <strong>{points} {points === 1 ? 'pt' : 'pts'}</strong>
                    </li>
                ))}
            </ol>
        </>
    );
}
