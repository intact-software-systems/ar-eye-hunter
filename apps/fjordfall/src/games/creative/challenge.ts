import type { PlayObject } from '../../play/play-object.ts';
import type { RuleTrigger } from '../../rules/object-rule.ts';
import type { FjordWorld } from '../../world/fjord-world.ts';
import { BridgeDelivery, isBrokenBridge } from '../broken-bridge.ts';
import type { GameStatus } from '../game-definition.ts';
import { colourIds, ColourReturn } from './lost-colours.ts';
import { GiantAwakening } from './sleeping-giant.ts';

interface Challenge {
    advance(tick: number): void;
    status(): GameStatus;
    hear?(source: PlayObject, sound: string, trigger: RuleTrigger['trigger'] | undefined): void;
}

export function challengeName(world: FjordWorld) {
    if (world.game) {
        return;
    }
    if (colourIds.every((id) => world.objects.some((item) => item.id === id))) {
        return 'The Lost Colours';
    }
    if (isBrokenBridge(world)) {
        return 'The Broken Bridge';
    }
    if (
        world.objects.some((item) => item.id === 'sleeping-giant') && world.objects.some((item) => item.id === 'ride')
    ) {
        return 'The Sleeping Giant';
    }
}

export function startChallenge(world: FjordWorld, objects: ReadonlyMap<string, PlayObject>): Challenge | undefined {
    switch (challengeName(world)) {
        case 'The Lost Colours':
            return new ColourReturn(objects);
        case 'The Broken Bridge':
            return BridgeDelivery.start(objects);
        case 'The Sleeping Giant':
            return new GiantAwakening(objects);
    }
}
