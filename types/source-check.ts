// Compile-only check that types/index.d.ts matches the source. Run with
// `npm run test:types`; nothing here runs.
import * as source from '../src/index.js';
import type * as declared from './index';

// Every declared export exists in the source, with a type that fits.
export const matchesDeclarations: typeof declared = source;

// Every export in the source is declared.
type Undeclared = Exclude<keyof typeof source, keyof typeof declared>;
export const nothingUndeclared: [ Undeclared ] extends [ never ] ? true : Undeclared = true;
