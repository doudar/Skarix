// Compiles the optional Bluetooth speed helper on Linux. Without a C compiler Skarix still
// builds and cuts, and setup leaves out that step.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

if (process.platform === 'linux') {
  mkdirSync('build/linux', { recursive: true });
  const compile = (...extra) =>
    spawnSync(
      process.env.CC || 'cc',
      [
        '-O2',
        '-Wall',
        '-Wextra',
        '-s',
        ...extra,
        '-o',
        'build/linux/skarix-link',
        'native/skarix-link.c',
      ],
      { encoding: 'utf8' },
    );
  // A static helper also runs on systems older than the one that built it.
  let result = compile('-static');
  if (result.status !== 0) result = compile();
  if (result.status !== 0)
    console.warn(`Faster Bluetooth helper not built: ${result.stderr || result.error?.message}`);
}
