'use strict';

const path = require('path');
const { build } = require('esbuild');

const root = path.join(__dirname, '..');
const outputs = ['src/storage/saveAdapter.js', 'mobile/storage/saveAdapter.js'];

async function main() {
  for (const output of outputs) {
    await build({
      entryPoints: [path.join(root, 'src/storage/saveAdapter.ts')],
      bundle: true,
      format: 'iife',
      globalName: 'JBSaveAdapter',
      outfile: path.join(root, output),
    });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
