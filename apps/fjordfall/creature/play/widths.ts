import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

export const widths = { samples: 9, min: .055, max: .8 } as const;
export function validWidths(value: ApiJsonValue | undefined): boolean {
    return value === undefined || Array.isArray(value) && value.length === widths.samples &&
            Array.from(value).every((w) => typeof w === 'number' && w >= widths.min && w <= widths.max);
}
