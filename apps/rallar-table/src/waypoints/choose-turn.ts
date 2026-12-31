import type { Difficulty } from '../computer-match.tsx';
import { bonus, canVisit, goals, points, routes, travel, type Traveler, type View } from './waypoints.ts';

interface Forecast {
    readonly traveler: Traveler;
    readonly projects: readonly number[];
    readonly remaining: number;
}
const stops = routes.map((_, index) => index);

export function chooseTurn(view: View, level: Difficulty, random: number) {
    const { goal, projects, side, travelers, round } = view;
    if (view.result || goal === undefined) {
        return;
    }
    const traveler = travelers[side];
    const choices = stops.filter((stop) => canVisit(traveler, stop));
    if (level === 'Easy') {
        return choices[Math.floor(random * choices.length)];
    }
    const depth = level === 'Expert' ? 8 : level === 'Hard' ? 2 : 1;
    const forecast = { traveler, projects, remaining: 9 - round };
    const objective = goal;
    const scores = new Map<string, number>();
    function bestJourney(state: Forecast, depth: number): number {
        const { time, skills } = state.traveler;
        if (state.remaining === 0) {
            return bonus(state.traveler, objective);
        }
        if (depth === 0) {
            const [major, minor] = goals[objective];
            return Math.min(3, skills[major]) + Math.min(2, skills[minor]) + (time === 0 ? -1.5 : 0);
        }
        const key = [depth, time, ...skills, ...state.projects].join('.');
        const known = scores.get(key);
        if (known !== undefined) {
            return known;
        }
        const legal = stops.filter((stop) => canVisit(state.traveler, stop));
        const score = Math.max(...legal.map((stop) => estimate(state, stop, depth)));
        scores.set(key, score);
        return score;
    }
    function estimate(state: Forecast, stop: number, depth: number): number {
        const { projects, remaining, traveler } = state;
        const next = {
            traveler: travel(traveler, stop),
            remaining: remaining - 1,
            projects: stop < 4 ? projects : projects.with(stop - 4, 1)
        };
        const earlyClaim = level === 'Expert' && stop >= 4 && projects[stop - 4] === 0 ? remaining * 0.2 : 0;
        return points(projects, stop) + earlyClaim + bestJourney(next, depth - 1);
    }
    const values = choices.map((stop) => estimate(forecast, stop, depth));
    const best = level === 'Beginner' ? Math.min(...values) : Math.max(...values);
    const candidates = choices.filter((_, index) => values[index] === best);
    return candidates[Math.floor(random * candidates.length)];
}
