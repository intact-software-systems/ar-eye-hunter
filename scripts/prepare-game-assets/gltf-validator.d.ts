declare module 'gltf-validator' {
    interface ValidationReport {
        readonly issues: {
            readonly numErrors: number;
            readonly messages: readonly {
                readonly severity: number;
                readonly code: string;
                readonly message: string;
            }[];
        };
    }

    export function validateBytes(bytes: Uint8Array): Promise<ValidationReport>;
}
