import { projectName, type WorldObject } from '../../world/fjord-world.ts';
import { canSwitchWorld } from '../../world/studio-view.ts';
import type { Studio } from '../../world/studio.ts';
import type { GameStatus } from '../game-definition.ts';
import type { AdventureGoal } from './open-adventure.ts';

interface Props {
    readonly studio: Studio;
    readonly game: GameStatus;
    readonly theme: AdventureGoal;
}

function illuminate(item: WorldObject): WorldObject {
    const surfaceEffects = { ...item.surfaceEffects };
    for (const ink of item.sketch.grid) {
        if (ink) {
            surfaceEffects[ink] = 'Lights';
        }
    }
    return { ...item, surfaceEffects };
}

export function KeepEnding({ studio, game, theme }: Props) {
    const view = studio.snapshot();
    const mountain = theme === 'The Sleeping Mountain' || theme === 'The Festival of Dragons';
    if (!mountain && theme !== 'The Last Firefly') {
        return null;
    }
    async function keep() {
        const { game: played, ...world } = view.world;
        if (!played || view.testing || studio.room || !canSwitchWorld(view)) {
            return;
        }
        const objects = world.objects.map((item) => {
            const role = played.objectives.findIndex((goal) => goal.object === item.id);
            if (role < 0) {
                return item;
            }
            if (!mountain) {
                return illuminate(item);
            }
            if (role === 2) {
                return { ...item, name: (game.progress + ' · ' + game.instruction).slice(0, 48) };
            }
            return role === (game.progress === 'Song' ? 0 : 1) ? illuminate(item) : item;
        });
        const id = studio.nextId();
        const name = projectName(
            mountain
                ? game.progress + (theme === 'The Festival of Dragons' ? ' Festival' : ' Mountain')
                : 'Firefly trail',
            view.worlds
        );
        await studio.files.switchWorld({ ...world, id, name, objects });
        if (studio.snapshot().world.id === id) {
            studio.mode('Build');
        }
    }
    return (
        <>
            {mountain && <div>{game.instruction}</div>}
            {!studio.room && !view.testing && (
                <button disabled={!canSwitchWorld(view)} onClick={() => void keep()}>Keep ending</button>
            )}
        </>
    );
}
