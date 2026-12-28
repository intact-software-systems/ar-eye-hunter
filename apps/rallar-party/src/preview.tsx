import { useState } from 'react';
import { createRoot } from 'react-dom/client';

import type { Letter, TriviaQuestion } from '../trivia.ts';
import { TriviaRound } from './trivia-round.tsx';
import './trivia.css';

const question: TriviaQuestion = {
    prompt: 'Which planet is home to the Great Red Spot?',
    choices: { A: 'Mars', B: 'Venus', C: 'Jupiter', D: 'Neptune' }
};

const sampleReveal = {
    kind: 'reveal',
    reveal: { correct: 'C', explanation: 'The Great Red Spot is a huge storm in the atmosphere of Jupiter.' },
    standings: [
        { alias: 'Atlas', rank: 1, points: 5 },
        { alias: 'Comet', rank: 2, points: 4 },
        { alias: 'Nova', rank: 2, points: 4 },
        { alias: 'Orbit', rank: 4, points: 3 },
        { alias: 'Solis', rank: 5, points: 2 },
        { alias: 'Vega', rank: 6, points: 0 }
    ]
} as const;

function Preview() {
    const [screen, setScreen] = useState(false);
    const [answer, setAnswer] = useState<Letter>();
    const [revealed, setRevealed] = useState(false);

    return (
        <>
            <nav aria-label="Preview layout">
                <button aria-pressed={!screen} onClick={() => setScreen(false)}>Phone</button>
                <button aria-pressed={screen} onClick={() => setScreen(true)}>Shared screen</button>
            </nav>
            <TriviaRound
                question={question}
                position={5}
                total={5}
                phase={revealed ? sampleReveal : { kind: 'open', seconds: 20 }}
                audience={screen ? { kind: 'screen' } : { kind: 'phone', answer, onConfirm: setAnswer }}
            />
            <footer>
                <span>Rallar Party · Preview</span>
                <button
                    onClick={() => {
                        if (revealed) {
                            setAnswer(undefined);
                        }
                        setRevealed(!revealed);
                    }}
                >
                    {revealed ? 'Try again' : 'Show reveal'}
                </button>
                <small>Sample scores · Timer paused</small>
            </footer>
        </>
    );
}

const root = document.getElementById('root');
if (root) {
    createRoot(root).render(<Preview />);
}
