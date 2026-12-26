import { explorerGestures, type ExplorerGesture } from '../../play/explorer-gesture.ts';
import {
    isWear,
    type Wearable,
    type WearSlot
} from './wearable.ts';

export const explorerOptions = {
    body: ['Classic', 'Small', 'Tall'],
    face: ['Smile', 'Freckles', 'Robot', 'Fox'],
    skin: ['Honey', 'Chestnut', 'Peach', 'Umber', 'Mint'],
    hair: ['Beanie', 'Curls', 'Braid', 'Spikes', 'Bare'],
    coat: ['Teal', 'Coral', 'Violet', 'Gold', 'Navy'],
    gear: ['Pack', 'Goggles', 'Tank', 'None'],
    magic: ['None', 'Horns', 'Ears', 'Fins'],
    movement: ['Stride', 'Bounce', 'Glide']
} as const;

export const answers = ['Look', 'Bounce', 'Proud', 'Peek'] as const;
interface Greeting {
    readonly move: ExplorerGesture;
    readonly answer: typeof answers[number];
}
function isGreeting(value: unknown): value is Greeting {
    return !!value && typeof value === 'object' && Object.keys(value).length === 2 && 'move' in value &&
        'answer' in value && explorerGestures.some((name) => name === value.move) &&
        answers.some((name) => name === value.answer);
}

export type Explorer =
    & {
        readonly [Field in keyof typeof explorerOptions]: typeof explorerOptions[Field][number];
    }
    & { readonly greeting?: Greeting; readonly wear?: Partial<Record<WearSlot, Wearable>>; };

export const explorerLooks = {
    Summit: {
        body: 'Classic',
        face: 'Smile',
        skin: 'Honey',
        hair: 'Beanie',
        coat: 'Teal',
        gear: 'Pack',
        magic: 'None',
        movement: 'Stride'
    },
    Robot: {
        body: 'Tall',
        face: 'Robot',
        skin: 'Mint',
        hair: 'Spikes',
        coat: 'Violet',
        gear: 'Goggles',
        magic: 'Horns',
        movement: 'Glide'
    },
    Fox: {
        body: 'Small',
        face: 'Fox',
        skin: 'Chestnut',
        hair: 'Curls',
        coat: 'Coral',
        gear: 'None',
        magic: 'Ears',
        movement: 'Bounce'
    },
    Diver: {
        body: 'Classic',
        face: 'Freckles',
        skin: 'Umber',
        hair: 'Braid',
        coat: 'Navy',
        gear: 'Tank',
        magic: 'Fins',
        movement: 'Glide'
    }
} as const satisfies Record<string, Explorer>;

export const defaultExplorer: Explorer = explorerLooks.Summit;

export function isExplorer(value: unknown): value is Explorer {
    if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) {
        return false;
    }
    const fields = Object.entries(explorerOptions);
    const worn = Object.hasOwn(value, 'wear');
    const greeting = Object.hasOwn(value, 'greeting');
    return (!greeting || 'greeting' in value && isGreeting(value.greeting)) &&
        Object.keys(value).length === fields.length + Number(worn) + Number(greeting) &&
        (!worn || 'wear' in value && isWear(value.wear)) &&
        fields.every(([field, options]) =>
            Object.hasOwn(value, field) && options.some((name) => name === Reflect.get(value, field))
        );
}

export function decodeExplorer(value: unknown): Explorer {
    return isExplorer(value) ? value : defaultExplorer;
}
