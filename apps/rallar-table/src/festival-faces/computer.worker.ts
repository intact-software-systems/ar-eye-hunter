import { runComputer } from '../run-computer.ts';
import { FestivalPlayer } from './choose-turn.ts';

const player = new FestivalPlayer();
runComputer(player.chooseTurn.bind(player));
