import type {
    CompanionBond,
    CompanionHouse,
    GrowthStage,
    HomeDecoration
} from '../companion-choice.ts';
import { decorations } from '../house-decorations.ts';

export function areDiscoveries(value: unknown): value is NonNullable<CompanionBond['discoveries']> {
    return Array.isArray(value) && value.length > 0 && value.length <= 3 &&
        new Set(value).size === value.length &&
        [...value].every((item) => item === 'Trout' || item === 'Sunstone' || item === 'Shell');
}

function isDecoration(value: unknown): value is HomeDecoration {
    return typeof value === 'string' && decorations.some((item) => item === value);
}

export function isHouse(value: unknown): value is CompanionHouse {
    if (!value || typeof value !== 'object') {
        return false;
    }
    if ('mural' in value) {
        const pixels = value.mural;
        if (
            !Array.isArray(pixels) || pixels.length !== 100 ||
            !Array.from(pixels).every((colour) => Number.isInteger(colour) && colour >= 0 && colour <= 0xffffff)
        ) {
            return false;
        }
    }
    return Object.keys(value).length === ('mural' in value ? 5 : 4) &&
        'roof' in value && (value.roof === 'Gable' || value.roof === 'Round' || value.roof === 'Flat') &&
        'paint' in value && (value.paint === 'Berry' || value.paint === 'Lagoon' || value.paint === 'Honey') &&
        'left' in value && isDecoration(value.left) && 'right' in value && isDecoration(value.right);
}

export function checkSouvenir(house: CompanionHouse, bond: object): CompanionHouse {
    if (house.left !== 'Shell' && house.right !== 'Shell') {
        return house;
    }
    const found = 'discoveries' in bond && Array.isArray(bond.discoveries) && bond.discoveries.includes('Shell');
    if (found && house.left !== house.right) {
        return house;
    }
    return {
        ...house,
        left: house.left === 'Shell' && !found ? 'Empty' : house.left,
        right: house.right === 'Shell' ? 'Empty' : house.right
    };
}

export function isGarden(value: unknown): value is GrowthStage {
    return typeof value === 'string' && ['Sprout', 'Bud', 'Bloom'].includes(value);
}
