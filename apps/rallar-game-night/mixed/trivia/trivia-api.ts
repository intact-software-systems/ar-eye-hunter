import { triviaGame } from '../../../rallar-party/server/trivia-game.ts';
import { capacity, triviaProtocol } from '../../../rallar-party/trivia.ts';
import { serveMixedApi } from '../serve-mixed-api.ts';

await serveMixedApi({ game: triviaGame, capacity, protocol: triviaProtocol });
