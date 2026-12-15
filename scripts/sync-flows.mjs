#!/usr/bin/env node
// Copies labs/<slug>/flow/flow.json to public/lab-flow/<slug>.json for the static site.
import { readdirSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const out = join(root, 'public/lab-flow');
mkdirSync(out, { recursive: true });
for (const slug of readdirSync(join(root, 'labs'))) {
  const src = join(root, 'labs', slug, 'flow', 'flow.json');
  if (!existsSync(src)) continue;
  copyFileSync(src, join(out, slug + '.json'));
  console.log(`${slug} → public/lab-flow/${slug}.json`);
}
