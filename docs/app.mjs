import { analyze, brief, compare, toMarkdown, DEFAULT_CATEGORIES, LIMITS } from './core.mjs';

const $ = (id) => document.getElementById(id);
let last = null;

const demo = (items) => JSON.stringify({
  feeds: [
    { title: 'Synthetic Agent Weekly', url: 'https://agents.example/', articles: items },
    { title: 'Synthetic Builder Notes', url: 'https://builders.example/', articles: [
      { id: 'b1', title: 'Open source CLI for agent testing', url: 'https://builders.example/cli', published: '2026-01-12', summary: 'A fictional open source developer CLI used to test AI agents locally.' },
      { id: 'b2', title: 'Undated note on newsletter growth', url: 'https://builders.example/growth', summary: 'A fictional marketing note.' }
    ] }
  ]
}, null, 2);
const first = { id: 'a1', title: 'Teams trial local AI agents', url: 'https://agents.example/local?utm_source=demo', published: '2026-01-10', summary: 'A fictional report about startup teams trialling local AI agents.' };
const later = { id: 'a2', title: 'Benchmark study of agent memory', url: 'https://agents.example/memory', published: '2026-01-14', summary: 'A fictional research benchmark for LLM agent memory.' };

$('categories').value = JSON.stringify(DEFAULT_CATEGORIES, null, 2);
$('date').value = new Date().toISOString().slice(0, 10);
$('demo').onclick = () => {
  $('before').value = demo([first]);
  $('input').value = demo([first, { ...first, url: 'https://agents.example/local' }, later]);
  $('date').value = '2026-01-15';
  $('interests').value = 'Local agents: local, agents';
  render(analyze);
};

$('files').onchange = async (e) => {
  try {
    const feeds = [];
    for (const file of [...e.target.files].slice(0, LIMITS.feeds)) {
      if (file.size > LIMITS.inputChars) throw new Error('size');
      const text = (await file.text()).replace(/^﻿/, '');
      if (text.trimStart().startsWith('<')) feeds.push({ name: file.name, content: text });
      else {
        const j = JSON.parse(text);
        feeds.push(...(Array.isArray(j) ? j : j.feeds ?? [j]));
      }
    }
    $('input').value = JSON.stringify({ feeds }, null, 2);
    $('status').textContent = `Imported ${feeds.length} feed(s). Press Analyze.`;
  } catch {
    $('status').textContent = 'Import failed: a file is too large or is not XML or JSON.';
  }
  e.target.value = '';
};

function dataset(text) {
  const t = text.trim();
  if (t.startsWith('<')) return { feeds: [{ content: t }] };
  const j = JSON.parse(t);
  return Array.isArray(j) ? { feeds: j } : Array.isArray(j.feeds) ? j : { feeds: [j] };
}

function settings() {
  return {
    evaluationDate: $('date').value,
    thresholds: { recentDays: Number($('recent').value), agingDays: Number($('aging').value) },
    categories: JSON.parse($('categories').value),
    interests: $('interests').value.split('\n').filter((l) => l.trim()).map((l) => {
      const [name, ...rest] = l.split(':');
      const keywords = rest.join(':').split(',').map((k) => k.trim()).filter(Boolean);
      return keywords.length ? { name: name.trim(), keywords } : name.trim();
    })
  };
}

const el = (tag, text) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; return n; };
const cell = (v) => (v === null || v === undefined ? '—' : Array.isArray(v) ? v.map(cell).join(', ') : typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}: ${cell(x)}`).join('; ') : String(v));

function table(title, rows) {
  const out = $('out');
  out.append(el('h3', title));
  if (!rows?.length) { out.append(el('p', 'None.')); return; }
  const t = el('table'), head = el('tr'), cols = Object.keys(rows[0]);
  head.append(...cols.map((c) => el('th', c)));
  t.append(head);
  for (const row of rows.slice(0, 200)) {
    const tr = el('tr');
    tr.append(...cols.map((c) => el('td', cell(row[c]))));
    t.append(tr);
  }
  const wrap = el('div');
  wrap.className = 'scroll';
  wrap.append(t);
  out.append(wrap);
  if (rows.length > 200) out.append(el('p', `${rows.length - 200} more rows in exports.`));
}

function render(op) {
  $('out').replaceChildren();
  last = null;
  let input;
  try {
    input = op === compare ? { before: dataset($('before').value), after: dataset($('input').value), ...settings() } : { ...dataset($('input').value), ...settings() };
  } catch {
    $('status').textContent = 'Could not read the input or settings: check the XML / JSON.';
    return;
  }
  const env = op(input);
  // The exported analysis includes the intelligence brief.
  last = op === analyze && env.results ? { ...env, results: { ...env.results, brief: brief(input).results } } : env;
  $('status').textContent = `Status: ${env.status}`;
  table('Findings', env.findings);
  const r = env.results;
  if (!r) return;
  if (op === compare) {
    table('New articles', r.newArticles);
    table('Newly appearing topics', r.newTopics);
    table(r.frequencyComparable ? 'Changed topic frequencies' : 'Topic frequencies (not compared: periods not declared equal)', r.topicChanges ?? []);
    table('New source references', r.addedSources);
    table('Removed source references', r.removedSources);
    table('Freshness changes', Object.entries(r.freshness).map(([dataset_, v]) => ({ dataset: dataset_, ...v })));
  } else {
    const b = last.results.brief;
    table('Brief: prioritized next actions', b.nextActions);
    table('Brief: recent relevant articles', b.recentRelevantArticles);
    table('Source inventory', r.sources);
    table('Duplicate analysis', [{ total: r.stats.totalArticles, unique: r.stats.uniqueArticles, duplicates: r.stats.duplicateCount, 'reduction %': r.stats.duplicateReductionPct, uncertain: r.stats.uncertainGroups }]);
    table('Confirmed duplicate groups', r.duplicates.groups);
    table('Uncertain matches', r.duplicates.uncertain);
    table('Freshness dashboard', [r.stats.freshness]);
    table('Publication frequency (supplied records only)', r.stats.publicationFrequency);
    table('Missing metadata', [r.stats.missingMetadata]);
    table('Topic discovery and opportunity radar (research leads)', r.topics.map(({ topic, score, scoreBreakdown, matchedKeywords, articleCount, sourceCount, researchQuestion, nextAction, supportingArticles }) =>
      ({ topic, score, scoreBreakdown, matchedKeywords, articleCount, sourceCount, researchQuestion, nextAction, references: supportingArticles.map((a) => a.url ?? a.articleId) })));
  }
  table('Limitations', env.limitations.map((limitation) => ({ limitation })));
}

$('run').onclick = () => render(analyze);
$('compare').onclick = () => render(compare);

for (const button of document.querySelectorAll('[data-export]')) {
  button.onclick = async () => {
    if (!last) { $('status').textContent = 'Run an analysis first.'; return; }
    const kind = button.dataset.export;
    const isJson = kind.endsWith('json');
    const text = isJson ? JSON.stringify(last, null, 2) : toMarkdown(last);
    if (kind.startsWith('copy')) {
      try { await navigator.clipboard.writeText(text); $('status').textContent = 'Copied.'; }
      catch { $('status').textContent = 'Clipboard unavailable; use Export.'; }
      return;
    }
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([text], { type: isJson ? 'application/json' : 'text/markdown' }));
    a.download = `rss-intelligence.${isJson ? 'json' : 'md'}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
}
