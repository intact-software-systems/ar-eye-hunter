export const beacons = [6, 8];
export const cells = Array.from({ length: 15 }, (_, index) => 'ABC'[index % 3] + (1 + Math.floor(index / 3)));
export function distance(from: number, to: number) {
    return Math.abs(from % 3 - to % 3) + Math.abs(Math.floor(from / 3) - Math.floor(to / 3));
}

export function distanceToBeacon(cell: number) {
    return Math.min(distance(cell, beacons[0]), distance(cell, beacons[1]));
}
