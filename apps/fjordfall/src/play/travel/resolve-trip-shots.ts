import type { TripCamera, TripShot } from '../trip-camera.ts';

export function resolveTripShots(
    { view, frame }: TripCamera.Playback,
    { player, companion }: TripCamera.Scene
): readonly TripShot[] {
    if (view) {
        return view === 'Fly' ? ['Bank', 'Dive'] : ['Dive', 'Surface'];
    }
    if (!player) {
        return [];
    }
    if (!frame.occupied) {
        return companion ? ['Arrival', 'Awakening', 'Companion', 'Welcome'] : ['Arrival', 'Awakening'];
    }
    const driver = player.driver;
    if (!player.thirdPerson || player.mounted || !driver) {
        return [];
    }
    const shots: TripShot[] = [];
    const abilities = driver.item.abilities?.enabled;
    if (abilities?.includes('Drive') && !driver.flying) {
        shots.push('Drive');
    }
    if (abilities?.includes('Fly')) {
        shots.push('Bank');
        if (driver.flying) {
            shots.push('Takeoff');
        }
    }
    return shots;
}
