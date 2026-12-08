import { readFile, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { build } from 'vite';
import { imagePaths } from './src/features/public-site/image-paths.js';
import { readThemeScript, themeScriptPath } from './theme-config.mjs';

const root = import.meta.dirname;
const types = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

async function inlineImage(path) {
  const data = await readFile(new URL(`./public${path}`, import.meta.url));
  return `data:${types[extname(path)]};base64,${data.toString('base64')}`;
}

const clubMenu = JSON.parse(await readFile(new URL('../backend/app/club_menu.json', import.meta.url), 'utf8'));
const clubImagePaths = Object.fromEntries(
  clubMenu.flatMap(({ categories }) =>
    categories.flatMap(({ items }) => items.map(([, , , photo]) => [photo, `/${photo}`])),
  ),
);
const images = Object.fromEntries(
  await Promise.all(
    Object.entries({ ...imagePaths, ...clubImagePaths }).map(async ([key, path]) => [key, await inlineImage(path)]),
  ),
);

const { output } = await build({
  root,
  configFile: false,
  publicDir: false,
  define: { __STANDALONE_IMAGES__: JSON.stringify(images) },
  esbuild: { jsx: 'automatic' },
  build: {
    write: false,
    cssCodeSplit: false,
    assetsInlineLimit: (path) => (path.endsWith('.woff2') ? true : undefined),
    rollupOptions: {
      input: `${root}/src/public.jsx`,
      output: { format: 'iife', inlineDynamicImports: true },
    },
  },
});

const script = output.find((file) => file.type === 'chunk' && file.isEntry).code;
const styles = output.find((file) => file.fileName.endsWith('.css')).source;
const template = await readFile(new URL('./index.html', import.meta.url), 'utf8');
const favicon = await inlineImage('/assets/sym.png');
const themeScript = await readThemeScript();
const fontLicenses = await Promise.all(
  ['manrope', 'unbounded'].map((font) =>
    readFile(new URL(`./public/fonts/${font}-OFL.txt`, import.meta.url), 'utf8'),
  ),
);
const standalone = template
  .replace('/assets/sym.png', favicon)
  .replace(`<script src="${themeScriptPath}"></script>`, () => `<script>${themeScript}</script>`)
  .replace(
    '</head>',
    () => `<!--\n${fontLicenses.join('\n')}-->\n    <style>${styles}</style>\n  </head>`,
  )
  .replace(
    /<script type="module" src="\/src\/public\.jsx"><\/script>/,
    () => `<script>${script.replace(/<\/script/gi, '<\\/script')}</script>`,
  );

await writeFile(new URL('./dist/standalone.html', import.meta.url), standalone);
