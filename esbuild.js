const esbuild = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');
const outdir = path.join(__dirname, 'dist');

function copyWasm() {
  const source = path.join(__dirname, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
  const target = path.join(outdir, 'sql-wasm.wasm');
  if (!fs.existsSync(source)) {
    throw new Error(`No se encontró ${source}. Ejecuta "npm install" primero.`);
  }
  fs.mkdirSync(outdir, { recursive: true });
  fs.copyFileSync(source, target);
}

/** @type {import('esbuild').BuildOptions} */
const extensionConfig = {
  entryPoints: [path.join(__dirname, 'src', 'extension.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  outfile: path.join(outdir, 'extension.js'),
  external: ['vscode'],
  sourcemap: !production,
  minify: production,
  logLevel: 'info',
};

/** @type {import('esbuild').BuildOptions} */
const webviewConfig = {
  entryPoints: [path.join(__dirname, 'src', 'webview', 'main.tsx')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  outfile: path.join(outdir, 'webview.js'),
  sourcemap: !production,
  minify: production,
  define: {
    'process.env.NODE_ENV': JSON.stringify(production ? 'production' : 'development'),
  },
  loader: {
    '.css': 'css',
  },
  logLevel: 'info',
};

async function main() {
  copyWasm();

  if (watch) {
    const contexts = await Promise.all([esbuild.context(extensionConfig), esbuild.context(webviewConfig)]);
    await Promise.all(contexts.map((context) => context.watch()));
    console.log('[watch] Esperando cambios en src/…');
    return;
  }

  await Promise.all([esbuild.build(extensionConfig), esbuild.build(webviewConfig)]);
  console.log(production ? 'Build de producción completado.' : 'Build completado.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
