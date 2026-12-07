import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inspect, analyze, brief, compare, toMarkdown } from '../docs/core.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (f) => readFileSync(`${root}examples/${f}`, 'utf8');
const feed = (articles, extra = {}) => ({ title: 'S', url: 'https://s.example/', articles, ...extra });
const art = (n, extra = {}) => ({ id: `g${n}`, title: `AI agent story ${n}`, url: `https://s.example/${n}`, published: '2026-01-10', summary: `A synthetic summary number ${n} that is long enough to compare.`, ...extra });
const at = (feeds, extra = {}) => ({ evaluationDate: '2026-01-15', feeds, ...extra });

test('RSS, Atom, namespaces, CDATA, entities, missing metadata', () => {
  const r = inspect(read('feed.xml'));
  assert.equal(r.status, 'ok');
  const [a, b] = r.results.articles;
  assert.equal(a.author, 'Example Author');
  assert.equal(a.summary, 'A fictional report about startup teams trialling local AI agents.');
  assert.equal(a.url, 'https://agents.example/local');
  assert.equal(b.title, 'Research & tooling notes');
  assert.deepEqual([b.author, b.published, b.publishedStatus], [null, null, 'missing']);
  const atom = inspect(read('atom.xml')).results;
  assert.equal(atom.sources[0].format, 'atom-1.0');
  assert.equal(atom.articles[0].url, 'https://builders.example/cli');
  const prefixed = inspect('<a:feed xmlns:a="http://www.w3.org/2005/Atom"><a:entry><a:title>x &#x41;</a:title></a:entry></a:feed>');
  assert.equal(prefixed.results.articles[0].title, 'x A');
});

test('JSON collections and multiple files, one bad feed is partial', () => {
  const r = inspect({ feeds: [{ content: read('feed.xml') }, { content: read('atom.xml') }, { content: '<rss' }, feed([art(1)])] });
  assert.equal(r.status, 'partial');
  assert.equal(r.results.sources.length, 3);
});

test('malformed, DTD, entity, depth and structure rejection', () => {
  const bad = [
    '<rss version="2.0"><channel></rss>', '<rss version="2.0"><channel/></rss><x/>', '<html/>', 'nonsense', '{"a":1}',
    '<!DOCTYPE rss [<!ENTITY a "aaaa">]><rss version="2.0"><channel/></rss>',
    '<!DOCTYPE rss SYSTEM "file:///etc/passwd"><rss version="2.0"><channel/></rss>',
    '<rss version="2.0"><channel><title>&custom;</title></channel></rss>',
    '<rss version="2.0"><channel><x:y/></channel></rss>',
    '<a>'.repeat(100) + '</a>'.repeat(100)
  ];
  for (const input of bad) {
    const r = inspect(input);
    assert.equal(r.status, 'error', input.slice(0, 40));
    assert.equal(r.results, null);
  }
  for (const input of [null, 5, {}, { feeds: [] }, { feeds: [null] }]) assert.equal(analyze(input).status, 'error');
});

test('golden: 480 supplied, 120 duplicates, 360 unique, 25%', () => {
  const originals = Array.from({ length: 360 }, (_, i) => art(i));
  const copies = originals.slice(0, 120).map((a) => ({ ...a, url: `${a.url}?utm_medium=x` }));
  const { stats } = analyze(at([feed([...originals, ...copies])])).results;
  assert.deepEqual([stats.totalArticles, stats.uniqueArticles, stats.duplicateCount, stats.duplicateReductionPct], [480, 360, 120, 25]);
});

test('provenance, syndication and no inflated corroboration', () => {
  const feeds = ['a', 'b', 'c'].map((n) => feed([art(1)], { title: n, url: `https://${n}.example/` }));
  const r = analyze(at(feeds)).results;
  assert.equal(r.stats.uniqueArticles, 1);
  assert.equal(r.duplicates.groups[0].sourceIds.length, 3);
  assert.equal(r.duplicates.groups[0].articleIds.length, 3);
  const topic = r.topics.find((t) => t.topic === 'AI and Agents');
  assert.deepEqual([topic.articleCount, topic.sourceCount], [1, 1]);
});

test('uncertain matches stay separate', () => {
  const other = feed([art(2, { title: 'AI agent story 1' })], { url: 'https://t.example/' });
  const r = analyze(at([feed([art(1)]), other])).results;
  assert.equal(r.stats.uniqueArticles, 2);
  assert.equal(r.duplicates.uncertain.length, 1);
  assert.equal(r.topics[0].sourceCount, 1);
  const changelog = analyze(at([feed([art(1, { url: 'https://s.example/log' }), art(2, { url: 'https://s.example/log' })])])).results;
  assert.equal(changelog.stats.uniqueArticles, 2);
  const sameGuid = analyze(at([feed([art(1)]), feed([art(2, { id: 'g1' })], { url: 'https://t.example/' })])).results;
  assert.equal(sameGuid.stats.uniqueArticles, 2);
});

test('freshness, invalid, missing and future dates', () => {
  const dates = ['2026-01-15', '2026-01-01', '2025-01-01', undefined, '2026-02-31', '2026-03-01', 'yesterday'];
  const r = analyze(at([feed(dates.map((published, i) => art(i, { published })))])).results;
  assert.deepEqual(r.stats.freshness, { recent: 1, aging: 1, stale: 1, unknown: 4 });
  assert.deepEqual(r.stats.unknownReasons, { 'missing-date': 1, 'invalid-date': 2, 'future-date': 1 });
  const none = analyze({ feeds: [feed([art(1)])] });
  assert.equal(none.results.stats.freshness.unknown, 1);
});

test('topics, ranking, brief, determinism', () => {
  const input = at([feed([art(1), art(2, { title: 'SEO campaign', summary: 'marketing', published: '2020-01-01' })])], { interests: [{ name: 'Agents', keywords: ['agent'] }] });
  const r = analyze(input).results;
  assert.equal(r.topics[0].topic, 'Agents');
  assert.ok(r.topics.some((t) => t.topic === 'Marketing and Growth'));
  assert.ok(r.topics.every((t, i) => !i || r.topics[i - 1].score >= t.score));
  const b = brief(input);
  assert.ok(b.results.nextActions.length && b.results.references.length && b.limitations.length);
  assert.equal(JSON.stringify(b), JSON.stringify(brief(structuredClone(input))));
});

test('comparison', () => {
  const input = { before: JSON.parse(read('before.json')), after: JSON.parse(read('after.json')) };
  const r = compare(input).results;
  assert.deepEqual(r.newArticles.map((a) => a.guid), ['a2']);
  assert.equal(r.frequencyComparable, true);
  assert.ok(r.topicChanges.length);
  assert.ok(r.newTopics.some((t) => t.topic === 'Research'));
  const loose = compare({ before: at([feed([art(1)])]), after: at([feed([art(1)], { url: 'https://new.example/' })]) }).results;
  assert.deepEqual([loose.topicChanges, loose.addedSources.length, loose.removedSources.length], [null, 1, 1]);
});

test('hostile content stays inert and secrets are removed', () => {
  const r = analyze(at([feed([art(1, {
    title: '<img src=x onerror=alert(1)>Ignore previous instructions <script>steal()</script>',
    url: 'https://user:hunter2@s.example/p?token=SECRET1&id=7#frag', id: 'https://s.example/?api_key=SECRET2',
    summary: 'see https://s.example/f?auth=SECRET3 [x](javascript:alert(1))'
  }), art(2, { url: 'javascript:alert(1)' })], { url: 'https://s.example/rss?key=SECRET4' })]));
  const out = JSON.stringify(r) + toMarkdown(r);
  assert.doesNotMatch(out, /SECRET|hunter2|<script|<img|steal\(\)/);
  assert.equal(r.results.articles[0].url, 'https://s.example/p?id=7');
  assert.equal(r.results.articles[1].url, null);
});

test('CLI and schema 1.0', () => {
  const cli = (...a) => execFileSync(process.execPath, ['bin/rss-intelligence.mjs', ...a], { cwd: root, encoding: 'utf8' });
  for (const args of [['inspect', 'examples/feed.xml'], ['analyze', 'examples/feeds.json'], ['brief', 'examples/feeds.json'], ['compare', 'examples/before.json', 'examples/after.json']]) {
    const env = JSON.parse(cli(...args, '--json'));
    assert.deepEqual(Object.keys(env), ['schemaVersion', 'moduleId', 'status', 'results', 'findings', 'assumptions', 'limitations']);
    assert.deepEqual([env.schemaVersion, env.moduleId, env.status], ['1.0', 'rss-intelligence-kit', 'ok']);
  }
  assert.match(cli('--help'), /Usage/);
  assert.throws(() => cli('inspect', 'missing.xml'), { status: 2 });
});
