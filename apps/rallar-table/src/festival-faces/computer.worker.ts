import { runComputer } from '../run-computer.ts';
import { FestivalPlayer } from './festival-player.ts';

const player = new FestivalPlayer();
runComputer(player.chooseTurn.bind(player));
