import { publicDescription } from '../../../../rallar-cards/public-description.ts';
import { heartsGame } from '../../../../rallar-cards/server/hearts-game.ts';
import { hostedGame } from '../hosted-game.ts';

export default hostedGame(heartsGame, publicDescription.capacity);
