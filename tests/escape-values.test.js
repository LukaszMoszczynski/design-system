// @vitest-environment happy-dom
// No component prints an argument as markup, in JS or in PHP, whatever the argument is meant to be.
// The parity test's escaping probe cannot show this: it only compares JS with PHP, so a value that both print raw passes,
// and it skips numbers (count) and empty strings (className). Here every single value of every story's args, and every
// argument the stories leave out, is replaced by markup, one at a time, and the HTML must not contain that markup.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { collectCases, dockerAvailable, renderInJs, renderInPhp } from '../scripts/php-parity.mjs';

const MARKUP = `x"><i data-probe='1'>&`;
const RAW = '<i data-probe';
const ESCAPED = 'x&quot;&gt;&lt;i data-probe=&#39;1&#39;&gt;&amp;';
// Arguments that take ready HTML by design: `<component> <argument>`, a list item as `slides[]`.
const HTML_ARGUMENTS = ['organisms/carousel slides[]']; // the rendered cards

const DOCKER = dockerAvailable();
if (!DOCKER) console.warn('[escape-values] Docker is not available: the PHP twins are not checked.');

/** The argument names a render function takes, read from the defaults list of its PHP twin. */
function argumentNames({ file, exportName }) {
  const source = readFileSync(file.replace(/\.template\.js$/, '.template.php'), 'utf8');
  const phpName = `ds_${exportName.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`;
  const [, body = ''] = source.split(`function ${phpName}(`);
  const [, list = ''] = body.match(/^[\s\S]*?\[([^\]]*)\]\s*=\s*\$args/) ?? [];
  return [...list.matchAll(/'(\w+)'\s*=>/g)].map((match) => match[1]);
}

/** Copies of `value` with one text, number or empty value replaced by markup: [{ path, value }]. */
function withMarkup(value, path = '') {
  if (value === null || typeof value !== 'object') return typeof value === 'boolean' ? [] : [{ path, value: MARKUP }];
  return Object.entries(value).flatMap(([key, child]) => withMarkup(child, Array.isArray(value) ? `${path}[]` : `${path}${path && '.'}${key}`)
    .map((changed) => ({ path: changed.path, value: Array.isArray(value) ? value.with(Number(key), changed.value) : { ...value, [key]: changed.value } })));
}

async function collectProbes() {
  const cases = (await collectCases({ vi })).filter(({ story }) => !story.endsWith('escaping probe'));
  const probes = cases.flatMap((entry) => {
    const missing = argumentNames(entry).filter((name) => !(name in entry.args));
    const changed = [...withMarkup(entry.args), ...missing.map((name) => ({ path: name, value: { ...entry.args, [name]: MARKUP } }))];
    return changed.map(({ path, value }) => ({ ...entry, args: value, label: `${entry.component} ${entry.exportName}: ${path}`, argument: `${entry.component} ${path}` }));
  });
  return probes.filter(({ argument }) => !HTML_ARGUMENTS.includes(argument));
}

/** "<component> <function>: <argument>" of every probe whose HTML holds the raw markup. A thrown error prints nothing. */
const printedRaw = (probes, outputs) => [...new Set(probes.filter((probe, index) => outputs[index].html?.includes(RAW)).map(({ label }) => label))].sort();

describe('arguments are never printed as markup', async () => {
  const probes = await collectProbes();

  it('the probes reach the arguments the stories leave empty, numbers and list items', () => {
    const labels = new Set(probes.map(({ label }) => label));
    expect(labels).toContain('atoms/icon renderIcon: className');
    expect(labels).toContain('atoms/carousel-controls renderCarouselCounter: count');
    expect(labels).toContain('sections/faq renderFaq: items[].question');
  });

  it('JS', async () => {
    expect(printedRaw(probes, await renderInJs(probes, { vi }))).toEqual([]);
  }, 120000);

  it.skipIf(!DOCKER)('PHP', () => {
    expect(printedRaw(probes, renderInPhp(probes))).toEqual([]);
  }, 600000);
});

const CASES = [
  { component: 'atoms/icon', file: 'components/atoms/icon/icon.template.js', exportName: 'renderIcon', args: { name: 'plus', className: MARKUP }, prints: `class="ds-icon ds-icon--plus ${ESCAPED}"` },
  { component: 'atoms/icon', file: 'components/atoms/icon/icon.template.js', exportName: 'renderIcon', args: { name: 'plus', className: 'is-large is-first' }, prints: 'class="ds-icon ds-icon--plus is-large is-first"' },
  { component: 'atoms/carousel-controls', file: 'components/atoms/carousel-controls/carousel-controls.template.js', exportName: 'renderCarouselCounter', args: { active: 2, count: MARKUP }, prints: `>3 / ${ESCAPED}</span>` },
  { component: 'atoms/carousel-controls', file: 'components/atoms/carousel-controls/carousel-controls.template.js', exportName: 'renderCarouselCounter', args: { active: 2, count: 16 }, prints: '>3 / 16</span>' },
];

describe('icon className and carousel count: markup comes out escaped, ordinary values as they are', () => {
  const expectPrinted = (outputs) => CASES.forEach(({ exportName, prints }, index) => expect.soft(outputs[index].html, exportName).toContain(prints));

  it('JS', async () => expectPrinted(await renderInJs(CASES, { vi })));
  it.skipIf(!DOCKER)('PHP', () => expectPrinted(renderInPhp(CASES)), 60000);
});
