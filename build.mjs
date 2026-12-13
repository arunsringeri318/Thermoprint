#!/usr/bin/env node
/*
 * Build the single-file ThermoPrint app.
 * Concatenates the pure encoders, core, UI modules and stylesheet
 * into one HTML document with no external requests.
 */

import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const read = (file) => readFileSync(join(root, file), 'utf8');

const template = read('src/index.html');
const styles = read('src/styles.css');
const encoders = read('core-encoders.js');
const core = read('src/core.js');
const uiFiles = readdirSync(join(root, 'src/ui'))
    .filter((file) => file.endsWith('.js'))
    .sort();
const ui = uiFiles.map((file) => `/* ---- src/ui/${file} ---- */\n` + read('src/ui/' + file)).join('\n\n');

const script = [encoders, core, ui].join('\n\n');

for (const [name, text] of [['stylesheet', styles], ['script', script]]) {
    if (text.includes('</script>')) {
        throw new Error(`Refusing to inline: ${name} contains a closing script tag.`);
    }
}

if (!template.includes('<!-- INLINE_CSS -->') || !template.includes('<!-- INLINE_JS -->')) {
    throw new Error('Template is missing an inline placeholder.');
}

const html = template
    .replace('<!-- INLINE_CSS -->', () => '<style>\n' + styles + '\n</style>')
    .replace('<!-- INLINE_JS -->', () => '<script>\n' + script + '\n</script>');

if (html.includes('<!-- INLINE_')) throw new Error('A placeholder was left behind.');

const output = join(root, 'thermoprint.html');
writeFileSync(output, html, 'utf8');
const bytes = statSync(output).size;
console.log(`Built ${output}`);
console.log(`  ${html.split('\n').length} lines, ${(bytes / 1024).toFixed(1)} KB`);
console.log(`  ${uiFiles.length} UI modules, ${(script.length / 1024).toFixed(1)} KB JS`);
