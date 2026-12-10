'use strict';
// Syntax-checks every source, build and test file with `node --check`.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const files = [
  ...fs.readdirSync(path.join(root, 'src')).map(f => path.join('src', f)),
  ...fs
    .readdirSync(path.join(root, 'tests'))
    .filter(f => f.endsWith('.cjs'))
    .map(f => path.join('tests', f)),
  'build.cjs',
  path.join('scripts', 'verify-build.cjs'),
];
for (const f of files) execFileSync(process.execPath, ['--check', path.join(root, f)], { stdio: 'inherit' });
console.log(`OK: ${files.length} files pass node --check`);
