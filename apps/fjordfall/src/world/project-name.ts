import type { FjordWorld } from './fjord-world.ts';
export function projectName(landscape: string, worlds: readonly FjordWorld[]) {
    let name = landscape;
    let number = 2;
    while (worlds.some((world) => world.name === name)) {
        name = landscape + ' ' + number++;
    }
    return name;
}
