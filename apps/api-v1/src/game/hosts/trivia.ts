import { triviaGame } from '../../../../rallar-party/server/trivia-game.ts';
import { capacity } from '../../../../rallar-party/trivia.ts';
import { hostedGame } from '../hosted-game.ts';

export default hostedGame(triviaGame, capacity);
