import { main } from './lifecycle.mjs';

process.exitCode = main(process.argv.slice(2));
