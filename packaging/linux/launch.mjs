// Print only the validated fixed entry path. The shell then execs Node, preserving signals.
import { cli, installed, load, state } from './files.mjs';
if (process.getuid() === 0) process.exit(1);
console.log(installed(load(state + '/active.json').version) + '/' + cli);
