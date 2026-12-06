export type MutationAstValue =
    | MutationAstRecord
    | readonly MutationAstValue[]
    | string
    | number
    | bigint
    | boolean
    | null
    | undefined;

export interface MutationAstRecord {
    readonly [key: string]: MutationAstValue;
}

export interface MutationAstNode extends MutationAstRecord {
    readonly type: string;
}

export function decodeMutationAstNode(value: unknown): MutationAstNode | undefined {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value as MutationAstNode
        : undefined;
}
