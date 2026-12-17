// Run from the project root. esbuild is kept outside project dependencies.
import fs from 'node:fs/promises';
import path from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// ESBUILD_MODULE may point to a temporary esbuild install; no app dependencies change.
const { build } = require(process.env.ESBUILD_MODULE || 'esbuild');
const root = process.cwd();
const directory = path.join(root, 'docs/prototypes/verification-run-detail-layouts');
await build({ entryPoints:[path.join(directory, 'controls.tsx')], outfile:path.join(directory,'assets/controls.js'), bundle:true, minify:true, format:'iife', jsx:'automatic', define:{'process.env.NODE_ENV':'"production"'}, alias:{'@':root} });
const globals = await fs.readFile(path.join(root,'app/globals.css'),'utf8');
const theme = globals.match(/@theme inline \{[\s\S]*?\n\}/)[0];
const css = `@import "tailwindcss" source(none);\n@source "../../../components/ui/select.tsx";\n${theme}\n:root { --steer-action: #2f3036; --steer-action-hover: #202126; }`;
const result = await postcss([tailwind({base:root})]).process(css, { from:path.join(directory,'controls.css'), to:path.join(directory,'assets/controls.css') });
await fs.writeFile(path.join(directory,'assets/controls.css'), result.css);
