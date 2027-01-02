import { useState } from 'react';

import { playerNames, questionCount } from '../trivia.ts';
import { computeDueTriviaMove } from './compute-due-trivia-move.ts';
import type { TriviaMove, TriviaQuiz } from './replay-trivia.ts';
import { triviaPack } from './trivia-pack.ts';
import type { TriviaRoomProps } from './trivia-room.tsx';
import { TriviaRound } from './trivia-round.tsx';
import { useDueMove } from './use-due-move.ts';
import { useRoundTimer } from './use-round-timer.ts';
import { useServerTimePassed } from './use-server-time-passed.ts';

interface TriviaQuestionProps {
    readonly room: TriviaRoomProps;
    readonly quiz: TriviaQuiz;
}

/** One question of the quiz, with what this seat may do. It sends what its player asked for until the quiz shows it. */
export function TriviaQuestion({ room, quiz }: TriviaQuestionProps) {
    const { view: { seat, isConnected } } = room;
    const { question: { position, opens, closes, endsFrom, answers, ...question }, standings } = quiz;
    const [asked, ask] = useState<TriviaMove | null>(null);
    const isTimeUp = useServerTimePassed(endsFrom);
    const isClosed = question.isClosed || isTimeUp;
    const timer = useRoundTimer({ opens, closes }, isClosed);
    useDueMove(room, seat === null ? null : computeDueTriviaMove({ quiz, seat, asked, isClosed }));
    const { question: shown, reveal } = triviaPack.questions[position - 1];
    return (
        <>
            <TriviaRound
                question={shown}
                position={position}
                phase={isClosed
                    ? { kind: 'reveal', reveal, standings }
                    : { kind: 'open', timer: typeof timer === 'number' ? timer + 's' : timer }}
                audience={seat === null ? { kind: 'screen' } : {
                    kind: 'phone',
                    answer: answers[seat - 1],
                    isSending: asked !== null,
                    disabled: typeof timer !== 'number',
                    onConfirm: (letter) => ask({ kind: 'answer', question: position, letter })
                }}
            />
            {seat !== null && (
                <footer>
                    <span>{playerNames[seat - 1]}</span>
                    {isClosed && position < questionCount && (
                        <button
                            disabled={!isConnected || asked?.kind === 'next'}
                            onClick={() => ask({ kind: 'next', question: position })}
                        >
                            Next question
                        </button>
                    )}
                </footer>
            )}
        </>
    );
}
