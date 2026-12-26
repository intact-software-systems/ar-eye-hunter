import { runComputer } from '../run-computer.ts';
import type { View } from './battleship.ts';
import { chooseTurn } from './choose-turn.ts';

runComputer((view: View, level) => chooseTurn(view, level, Math.random));
