import type { PlaySpace } from '../physics/play-space.ts';
import type { PlayObject } from '../play-object.ts';

export function postStop(car: PlayObject, space: PlaySpace, tick: number) {
    if (tick < car.stopUntil) {
        return true;
    }
    const { id } = car.item;
    const far = car.item.abilities?.route[0];
    if (!far) {
        return false;
    }
    const returning = car.waypoint === 1;
    const target = returning ? car.item : far;
    if (Math.hypot(car.box.x - target.x, car.box.z - target.z) > .05) {
        if (
            !car.post && !returning &&
            space.objects.some((o) =>
                o.item.id === id + '-stop-0' && !o.broken && !o.open &&
                Math.hypot(o.box.x - car.box.x, o.box.z - car.box.z) < 3
            )
        ) {
            car.post = 'Carrying';
        }
        return false;
    }
    const station = space.objects.find((o) => o.item.id === id + '-stop-' + (returning ? 0 : 1));
    if (
        (returning || car.post) && station && !station.broken && !station.open &&
        Math.hypot(car.box.x - station.box.x, car.box.z - station.box.z) < 3
    ) {
        car.post = returning ? 'Carrying' : undefined;
        station.post = returning ? undefined : 'Delivered';
        station.postCar = returning ? undefined : car;
        if (returning) {
            const end = space.objects.find((o) => o.item.id === id + '-stop-1');
            if (end) {
                end.post = undefined;
                end.postCar = undefined;
            }
        }
    }
    car.waypoint = returning ? 0 : 1;
    car.stopUntil = tick + 90;
    return true;
}
