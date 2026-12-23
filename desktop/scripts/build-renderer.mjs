import { rollup } from 'rollup';
import typescript from '@rollup/plugin-typescript';
import nodeResolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import replace from '@rollup/plugin-replace';
import { mkdir, rm, copyFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const outDir = 'dist/renderer';
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

const bundle = await rollup({
  input: {
    index: 'src/renderer/index.tsx',
    reminder: 'src/renderer/reminder.tsx',
  },
  plugins: [
    replace({
      preventAssignment: true,
      'process.env.NODE_ENV': JSON.stringify('production'),
    }),
    nodeResolve({ browser: true, preferBuiltins: false }),
    commonjs(),
    typescript({
      tsconfig: './tsconfig.json',
      compilerOptions: {
        noEmit: false,
        module: 'ESNext',
        moduleResolution: 'Bundler',
        sourceMap: false,
        inlineSources: false,
      },
      exclude: ['tests/**'],
    }),
  ],
});

await bundle.write({
  dir: outDir,
  format: 'es',
  entryFileNames: '[name].js',
  chunkFileNames: 'chunks/[name]-[hash].js',
  assetFileNames: 'assets/[name]-[hash][extname]',
});
await bundle.close();

for (const file of ['index.html', 'reminder.html', 'styles.css', 'reminder.css']) {
  await copyFile(join('src/renderer', file), join(outDir, file));
}
console.log('Renderer bundled:', (await readdir(outDir)).join(', '));
