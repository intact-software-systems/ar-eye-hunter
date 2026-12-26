import { toError } from '@shared/resilience/to-error.ts';

import { requireBlackBoxControlServerConfiguration } from './control-server-configuration.ts';

try {
    requireBlackBoxControlServerConfiguration(process.env);
    console.log('The configuration is accepted.');
}
catch (error) {
    console.error(toError(error).message);
    process.exitCode = 1;
}
