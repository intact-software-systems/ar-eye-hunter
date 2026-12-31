import { localEnvironment } from './local-environment.ts';

Object.assign(process.env, localEnvironment());
await import('./api.ts');
