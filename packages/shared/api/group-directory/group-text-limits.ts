/** The longest name, slug and description of a group, in Unicode code points, as `maxLength` in the OpenAPI document. */
export const GROUP_TEXT_LIMITS = {
    displayName: 256,
    slug: 128,
    description: 4_096
} as const;

export function hasAtMostCharacters(text: string, limit: number): boolean {
    return text.length <= limit || Array.from(text).length <= limit;
}
