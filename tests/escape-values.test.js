// @vitest-environment happy-dom
// No component prints an argument as markup, in JS or in PHP, whatever the argument is meant to be.
// The parity test's escaping probe cannot show this: it only compares JS with PHP, so a value that both print raw passes,
// and it skips numbers (count) and empty strings (className). Here every single value of every story's args, and every
// argument the stories leave out, is replaced by markup, one at a time, and the HTML must not contain that markup. A second
// round starts the markup with a digit: PHP counts with such a text as a number, so it gets further than plain text.
import { describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { collectCases, dockerAvailable, PHP_IMAGE, renderInJs, renderInPhp, REPO_ROOT } from '../scripts/php-parity.mjs';

const MARKUP = `x"><i data-probe='1'>&`;
const MARKUP_AFTER_A_DIGIT = `1"><i data-probe='1'>&`;
const RAW = '<i data-probe';
const ESCAPED = 'x&quot;&gt;&lt;i data-probe=&#39;1&#39;&gt;&amp;';
// Arguments that take ready HTML by design: `<component> <argument>`, a list item as `slides[]`.
const HTML_ARGUMENTS = ['organisms/carousel slides[]']; // the rendered cards

const DOCKER = dockerAvailable();
if (!DOCKER) console.warn('[escape-values] Docker is not available: the PHP twins are not checked.');

const phpTemplate = (file) => file.replace(/\.template\.js$/, '.template.php');
const phpFunction = (exportName) => `ds_${exportName.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`;

/**
 * The argument names a render function takes, read from its PHP twin: the destructuring every twin opens with
 * (['name' => $name, …] = $args), and arguments read on their own ($args['button'] in the hero).
 */
function argumentNames({ file, exportName }) {
  const [, rest = ''] = readFileSync(phpTemplate(file), 'utf8').split(`function ${phpFunction(exportName)}(`);
  const [body] = rest.split(/^ *function /m); // up to the next function of the file
  const destructuring = body.match(/\[([^\]]*)\]\s*=\s*\$args/);
  if (!destructuring) throw new Error(`${phpFunction(exportName)}: no "[…] = $args" found, so its arguments would go untested.`);
  const destructured = destructuring[1].matchAll(/'(\w+)'\s*=>/g);
  const readAlone = body.matchAll(/\$args\['(\w+)'\]/g);
  return [...new Set([...destructured, ...readAlone].map(([, name]) => name))];
}

/** Copies of `value`, each with one text, number or empty value replaced by `markup`: [{ path, value }]. */
function withMarkup(value, markup, path = '') {
  if (typeof value === 'boolean') return []; // a flag is never printed
  if (value === null || typeof value !== 'object') return [{ path, value: markup }];
  const isList = Array.isArray(value);
  return Object.entries(value).flatMap(([key, child]) => {
    const childPath = isList ? `${path}[]` : [path, key].filter(Boolean).join('.');
    return withMarkup(child, markup, childPath).map((changed) => {
      const copy = isList ? [...value] : { ...value };
      copy[key] = changed.value;
      return { path: changed.path, value: copy };
    });
  });
}

function collectProbes(cases, markup) {
  const probes = cases.flatMap((entry) => {
    const missing = argumentNames(entry).filter((name) => !(name in entry.args));
    const changed = [...withMarkup(entry.args, markup), ...missing.map((name) => ({ path: name, value: { ...entry.args, [name]: markup } }))];
    return changed.map(({ path, value }) => ({ ...entry, args: value, label: `${entry.component} ${entry.exportName}: ${path}`, argument: `${entry.component} ${path}` }));
  });
  return probes.filter(({ argument }) => !HTML_ARGUMENTS.includes(argument));
}

/** Renders the probes with the PHP twins as a live site does: warnings do not stop the page. */
function renderLikeASite(probes) {
  const input = JSON.stringify(probes.map(({ file, exportName, args }) => ({ template: phpTemplate(file), function: phpFunction(exportName), args })));
  const result = spawnSync('docker', ['run', '--rm', '-i', '-v', `${REPO_ROOT}:/app:ro`, PHP_IMAGE, 'php', '/app/tests/helpers/render-php-like-a-site.php'],
    { input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
  if (result.status !== 0) throw new Error(`PHP stopped (exit ${result.status}): ${result.stderr || result.stdout || result.error}`);
  return JSON.parse(result.stdout);
}

/** "<component> <function>: <argument>" of every probe whose HTML holds the raw markup. A thrown error prints nothing. */
const printedRaw = (probes, outputs) => [...new Set(probes.filter((probe, index) => outputs[index].html?.includes(RAW)).map(({ label }) => label))].sort();

const STORY_CASES = (await collectCases({ vi })).filter(({ story }) => !story.endsWith('escaping probe'));

describe.each([
  { kind: 'markup', markup: MARKUP },
  { kind: 'a digit, then markup', markup: MARKUP_AFTER_A_DIGIT },
])('arguments are never printed as markup: $kind', ({ markup }) => {
  const probes = collectProbes(STORY_CASES, markup);

  it('the probes reach the arguments the stories leave empty, numbers and list items', () => {
    const labels = new Set(probes.map(({ label }) => label));
    expect(labels).toContain('atoms/icon renderIcon: className');
    expect(labels).toContain('atoms/carousel-controls renderCarouselCounter: count');
    expect(labels).toContain('sections/faq renderFaq: items[].question');
    expect(labels).toContain('sections/hero renderHero: button'); // read on its own, outside the destructuring
  });

  it('JS', async () => {
    expect(printedRaw(probes, await renderInJs(probes, { vi }))).toEqual([]);
  }, 120000);

  it.skipIf(!DOCKER)('PHP', () => {
    expect(printedRaw(probes, renderLikeASite(probes))).toEqual([]);
  }, 600000);
});

const ICON = { component: 'atoms/icon', file: 'components/atoms/icon/icon.template.js', exportName: 'renderIcon' };
const COUNTER = { component: 'atoms/carousel-controls', file: 'components/atoms/carousel-controls/carousel-controls.template.js', exportName: 'renderCarouselCounter' };
const CASES = [
  { ...ICON, args: { name: 'plus', className: MARKUP }, prints: `class="ds-icon ds-icon--plus ${ESCAPED}"` },
  { ...ICON, args: { name: 'plus', className: 'is-large is-first' }, prints: 'class="ds-icon ds-icon--plus is-large is-first"' },
  { ...COUNTER, args: { active: 2, count: MARKUP }, prints: `>3 / ${ESCAPED}</span>` },
  { ...COUNTER, args: { active: 2, count: 16 }, prints: '>3 / 16</span>' },
];

describe('icon className and carousel count: markup comes out escaped, ordinary values as they are', () => {
  const expectPrinted = (outputs) => CASES.forEach(({ exportName, prints }, index) => expect.soft(outputs[index].html, exportName).toContain(prints));

  it('JS', async () => expectPrinted(await renderInJs(CASES, { vi })));
  it.skipIf(!DOCKER)('PHP', () => expectPrinted(renderInPhp(CASES)), 60000);
});
