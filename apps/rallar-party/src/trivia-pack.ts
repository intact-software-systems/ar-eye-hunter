import type { TriviaQuestion, TriviaReveal } from '../trivia.ts';

export interface PackEntry {
    readonly question: TriviaQuestion;
    readonly reveal: TriviaReveal;
}

export const triviaPack = {
    version: 'pilot-1',
    questions: [
        {
            question: {
                prompt: 'Which aquarium resident needs three hearts to keep its blood moving?',
                choices: { A: 'Seahorse', B: 'Octopus', C: 'Clownfish', D: 'Sea turtle' }
            },
            reveal: {
                correct: 'B',
                explanation: 'Two octopus hearts pump blood to the gills. The third sends it around the body.'
            }
        },
        {
            question: {
                prompt: 'On which planet could you celebrate a birthday every 88 Earth days?',
                choices: { A: 'Venus', B: 'Mars', C: 'Mercury', D: 'Saturn' }
            },
            reveal: {
                correct: 'C',
                explanation:
                    'Mercury circles the Sun in about 88 Earth days, the shortest year of any planet in our solar system.'
            }
        },
        {
            question: {
                prompt: 'A drummer picks up a steel beater to strike a bent metal rod. Which instrument is it?',
                choices: { A: 'Tambourine', B: 'Triangle', C: 'Maracas', D: 'Snare drum' }
            },
            reveal: {
                correct: 'B',
                explanation: 'The triangle is a metal rod bent into three sides, with a small gap at one corner.'
            }
        },
        {
            question: {
                prompt: 'A postcard from the capital of Kenya lands on your mat. Which city sent it?',
                choices: { A: 'Accra', B: 'Kampala', C: 'Kigali', D: 'Nairobi' }
            },
            reveal: {
                correct: 'D',
                explanation:
                    'Nairobi is the capital of Kenya. Accra, Kampala and Kigali are in Ghana, Uganda and Rwanda.'
            }
        },
        {
            question: {
                prompt: 'If you trace every edge of a cube once, how many lines will you draw?',
                choices: { A: 'Twelve', B: 'Six', C: 'Eight', D: 'Sixteen' }
            },
            reveal: {
                correct: 'A',
                explanation: 'Four edges frame the top, four frame the bottom and four join them.'
            }
        }
    ] as const satisfies readonly PackEntry[]
} as const;
