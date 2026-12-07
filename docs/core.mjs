// RSS Intelligence Kit — pure deterministic engine. No I/O, no clock, no network.
export const SCHEMA_VERSION = '1.0';
export const MODULE_ID = 'rss-intelligence-kit';
export const LIMITS = Object.freeze({ inputChars: 5_000_000, depth: 32, nodes: 100_000, feeds: 100, articles: 5000, field: 20_000, categories: 50, topics: 50, keywords: 100 });
export const DEFAULT_THRESHOLDS = Object.freeze({ recentDays: 7, agingDays: 30 });
export const DEFAULT_CATEGORIES = Object.freeze({
  'AI and Agents': ['ai', 'artificial intelligence', 'agent', 'agents', 'llm', 'llms', 'machine learning', 'model', 'models'],
  'Startups and Business': ['startup', 'startups', 'founder', 'founders', 'funding', 'business', 'revenue', 'pricing'],
  'Developer Tools': ['developer', 'developers', 'sdk', 'cli', 'ide', 'debugger', 'compiler', 'api', 'tooling'],
  'Technology': ['technology', 'software', 'hardware', 'cloud', 'security', 'chip', 'chips'],
  'Marketing and Growth': ['marketing', 'growth', 'seo', 'audience', 'campaign', 'newsletter', 'conversion'],
  'Research': ['research', 'study', 'paper', 'benchmark', 'experiment', 'dataset'],
  'Open Source': ['open source', 'opensource', 'maintainer', 'maintainers', 'license', 'repository', 'fork']
});
const LIMITATIONS = [
  'Only explicitly supplied data is processed; nothing is fetched or verified.',
  'XML support is a bounded subset of RSS 2.0 and common Atom 1.0, not universal compatibility.',
  'Topics come from literal keyword rules; scores are heuristics, not evidence of demand, viability or correctness.',
  'Frequency and freshness describe the supplied records only, not feed availability or real publishing cadence.',
  'Secrets embedded in URL paths or free text (other than URL parameters) cannot be reliably detected.'
];

class InputError extends Error {}
const fail = (m) => { throw new InputError(m); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function hash(s) {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/* ---------- bounded XML subset ---------- */
const NAME = /[A-Za-z_][\w.\-]*(?::[A-Za-z_][\w.\-]*)?/y;
const PREDEFINED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s) {
  if (!s.includes('&')) return s;
  let out = '', last = 0;
  for (let i = s.indexOf('&'); i !== -1; i = s.indexOf('&', last)) {
    const m = /^&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[A-Za-z]{2,4});/.exec(s.slice(i, i + 11));
    if (!m) fail('Unsupported or malformed entity reference.');
    let ch;
    if (m[1][0] === '#') {
      const n = m[1][1] === 'x' ? parseInt(m[1].slice(2), 16) : parseInt(m[1].slice(1), 10);
      if (!(n === 9 || n === 10 || n === 13 || (n >= 32 && n <= 0xd7ff) || (n >= 0xe000 && n <= 0xfffd) || (n >= 0x10000 && n <= 0x10ffff))) fail('Invalid character reference.');
      ch = String.fromCodePoint(n);
    } else {
      if (!Object.hasOwn(PREDEFINED, m[1])) fail('Custom entities are not supported.');
      ch = PREDEFINED[m[1]];
    }
    out += s.slice(last, i) + ch;
    last = i + m[0].length;
  }
  return out + s.slice(last);
}

export function parseXml(src) {
  if (typeof src !== 'string') fail('XML input must be text.');
  if (src.length > LIMITS.inputChars) fail('Input exceeds size limit.');
  const s = src.replace(/^﻿/, '');
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(s)) fail('Malformed XML: control characters.');
  let i = 0, root = null, nodes = 0;
  const stack = [];
  const until = (end, from) => { const j = s.indexOf(end, from); if (j === -1) fail('Malformed XML: unterminated construct.'); return j; };
  const name = () => { NAME.lastIndex = i; const m = NAME.exec(s); if (!m) fail('Malformed XML: invalid name.'); i = NAME.lastIndex; return m[0]; };
  const space = () => { const st = i; while (' \t\r\n'.includes(s[i] ?? 'x')) i++; return i > st; };
  const text = (t) => {
    if (stack.length) stack.at(-1).children.push(t);
    else if (t.trim()) fail('Malformed XML: text outside root element.');
  };
  while (i < s.length) {
    if (s[i] !== '<') {
      let j = s.indexOf('<', i); if (j === -1) j = s.length;
      const raw = s.slice(i, j);
      if (raw.includes(']]>')) fail('Malformed XML: stray CDATA terminator.');
      text(decode(raw)); i = j;
    } else if (s.startsWith('<!--', i)) i = until('-->', i + 4) + 3;
    else if (s.startsWith('<![CDATA[', i)) {
      if (!stack.length) fail('Malformed XML: CDATA outside root element.');
      const j = until(']]>', i + 9); text(s.slice(i + 9, j)); i = j + 3;
    } else if (s.startsWith('<!', i)) fail('DTD and entity declarations are rejected.');
    else if (s.startsWith('<?', i)) i = until('?>', i + 2) + 2;
    else if (s[i + 1] === '/') {
      i += 2; const n = name(); space();
      if (s[i++] !== '>' || stack.pop()?.name !== n) fail('Malformed XML: mismatched closing tag.');
    } else {
      i++;
      const n = name(), attrs = new Map();
      let selfClose = false;
      for (;;) {
        const had = space();
        if (s[i] === '>') { i++; break; }
        if (s.startsWith('/>', i)) { i += 2; selfClose = true; break; }
        if (!had) fail('Malformed XML: bad tag.');
        const a = name(); space();
        if (s[i++] !== '=') fail('Malformed XML: attribute without value.');
        space();
        const q = s[i++];
        if (q !== '"' && q !== "'") fail('Malformed XML: unquoted attribute.');
        const j = until(q, i), v = s.slice(i, j);
        if (v.includes('<') || attrs.has(a) || attrs.size >= 64) fail('Malformed XML: invalid attributes.');
        attrs.set(a, decode(v)); i = j + 1;
      }
      if (++nodes > LIMITS.nodes) fail('XML exceeds element limit.');
      if (stack.length >= LIMITS.depth) fail('XML exceeds nesting depth limit.');
      let ns = stack.at(-1)?.ns ?? new Map([['xml', 'http://www.w3.org/XML/1998/namespace']]);
      if ([...attrs.keys()].some((k) => k === 'xmlns' || k.startsWith('xmlns:'))) {
        ns = new Map(ns);
        for (const [k, v] of attrs) if (k === 'xmlns') ns.set('', v); else if (k.startsWith('xmlns:')) ns.set(k.slice(6), v);
        if (ns.size > 64) fail('XML declares too many namespaces.');
      }
      const [prefix, local] = n.includes(':') ? n.split(':') : ['', n];
      if (prefix && !ns.has(prefix)) fail('Malformed XML: undeclared namespace prefix.');
      const el = { name: n, local, uri: ns.get(prefix) ?? '', attrs, ns, children: [] };
      if (stack.length) stack.at(-1).children.push(el);
      else if (root) fail('Malformed XML: multiple root elements.');
      else root = el;
      if (!selfClose) stack.push(el);
    }
  }
  if (!root || stack.length) fail('Malformed XML: unclosed or missing root element.');
  return root;
}

const ATOM = 'http://www.w3.org/2005/Atom';
const DC = 'http://purl.org/dc/elements/1.1/';
const CONTENT = 'http://purl.org/rss/1.0/modules/content/';
const kids = (el, local, uri) => el.children.filter((c) => typeof c !== 'string' && c.local === local && c.uri === uri);
const kid = (el, local, uri) => kids(el, local, uri)[0];
const textOf = (el) => (el ? el.children.map((c) => (typeof c === 'string' ? c : ' ' + textOf(c) + ' ')).join('').trim() : '');

function xmlFeed(src) {
  const r = parseXml(src);
  if (r.local === 'rss' && r.uri === '' && r.attrs.get('version') === '2.0') {
    const ch = kid(r, 'channel', '') ?? fail('RSS document has no channel.');
    const t = (el, n, u = '') => textOf(kid(el, n, u));
    return {
      format: 'rss-2.0', title: t(ch, 'title'), url: t(ch, 'link'), id: '',
      articles: kids(ch, 'item', '').map((it) => {
        const guidEl = kid(it, 'guid', ''), guid = textOf(guidEl);
        return {
          title: t(it, 'title'), id: guid,
          url: t(it, 'link') || (guidEl && guidEl.attrs.get('isPermaLink') !== 'false' && /^https?:/i.test(guid) ? guid : ''),
          published: t(it, 'pubDate') || t(it, 'date', DC), updated: t(it, 'updated', ATOM),
          author: t(it, 'author') || t(it, 'creator', DC),
          categories: kids(it, 'category', '').map(textOf),
          summary: t(it, 'description') || t(it, 'encoded', CONTENT)
        };
      })
    };
  }
  if (r.local === 'feed' && r.uri === ATOM) {
    const t = (el, n) => textOf(kid(el, n, ATOM));
    const link = (el) => kids(el, 'link', ATOM).find((l) => (l.attrs.get('rel') ?? 'alternate') === 'alternate')?.attrs.get('href') ?? '';
    const authors = (el) => kids(el, 'author', ATOM).map((a) => t(a, 'name')).filter(Boolean).join(', ');
    return {
      format: 'atom-1.0', title: t(r, 'title'), url: link(r), id: t(r, 'id'),
      articles: kids(r, 'entry', ATOM).map((e) => ({
        title: t(e, 'title'), id: t(e, 'id'), url: link(e), published: t(e, 'published'), updated: t(e, 'updated'),
        author: authors(e) || authors(r),
        categories: kids(e, 'category', ATOM).map((c) => c.attrs.get('label') || c.attrs.get('term') || ''),
        summary: t(e, 'summary') || t(e, 'content')
      }))
    };
  }
  return fail('Unsupported XML structure: expected RSS 2.0 or Atom 1.0.');
}

/* ---------- sanitising and normalising ---------- */
const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid)$/i;
const SENSITIVE = /(token|secret|passw|passwd|pwd|auth|signature|session|credential|jwt|api[-_]?key)|^(key|sig|sid|code|email)$|^x-(amz|goog)-/i;

function urls(raw) {
  let u;
  try { u = new URL(String(raw).trim().slice(0, 4000)); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  u.username = ''; u.password = '';
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  const routed = /^#[!/]/.test(u.hash);
  if (!routed) u.hash = '';
  const key = u.href;
  const root = u.pathname === '/' && !u.search && !routed;
  for (const k of [...u.searchParams.keys()]) if (SENSITIVE.test(k)) u.searchParams.delete(k);
  u.hash = '';
  return { key, safe: u.href, root };
}

const redact = (s) => s.replace(/\b[a-z][a-z0-9+.\-]{1,15}:\/\/[^\s<>"'`]+/gi, (m) => urls(m)?.safe ?? '[url removed]');
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function plain(v) {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).slice(0, LIMITS.field)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?(<\/\1\s*>|$)/gi, ' ')
    .replace(/<\/?[A-Za-z!][^<>]*>/g, ' ')
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, n) => ENT[n])
    .replace(/[\x00-\x1F\x7F​-‏‪-‮⁦-⁩]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return s ? redact(s) : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ZONES = { gmt: 0, ut: 0, utc: 0, z: 0, est: -300, edt: -240, cst: -360, cdt: -300, mst: -420, mdt: -360, pst: -480, pdt: -420 };

export function parseDate(v, endOfDay = false) {
  if (typeof v !== 'string' || !v.trim()) return { status: v == null || v === '' || typeof v === 'string' ? 'missing' : 'invalid', ms: null };
  const s = v.trim().slice(0, 64), bad = { status: 'invalid', ms: null };
  let y, mo, d, h = 0, mi = 0, se = 0, zone = 'z', m;
  if ((m = /^(\d{4})-(\d\d)-(\d\d)(?:[Tt ](\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?\s?([Zz]|[+-]\d\d:?\d\d)?)?$/.exec(s))) {
    [y, mo, d] = [+m[1], +m[2] - 1, +m[3]];
    if (m[4]) [h, mi, se, zone] = [+m[4], +m[5], +(m[6] ?? 0), m[7] ?? 'z'];
    else if (endOfDay) [h, mi, se] = [23, 59, 59];
  } else if ((m = /^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d\d):(\d\d)(?::(\d\d))?\s+([A-Za-z]{1,3}|[+-]\d{4})$/.exec(s))) {
    [d, mo, y, h, mi, se, zone] = [+m[1], MONTHS.indexOf(m[2].toLowerCase()), +m[3], +m[4], +m[5], +(m[6] ?? 0), m[7]];
  } else return bad;
  const base = Date.UTC(y, mo, d, h, mi, se), c = new Date(base);
  if (mo < 0 || c.getUTCMonth() !== mo || c.getUTCDate() !== d || h > 23 || mi > 59 || se > 59) return bad;
  const z = /^([+-])(\d\d):?(\d\d)$/.exec(zone);
  const off = z ? (z[1] === '-' ? -1 : 1) * (+z[2] * 60 + +z[3]) : ZONES[zone.toLowerCase()];
  if (off === undefined) return bad;
  return { status: 'valid', ms: base - off * 60000 };
}
const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());
const words = (s) => ` ${(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/* ---------- collection ---------- */
function toFeeds(input, depth = 0) {
  if (depth > 3) fail('Input nesting is too deep.');
  if (typeof input === 'string') {
    if (input.length > LIMITS.inputChars) fail('Input exceeds size limit.');
    const t = input.replace(/^﻿/, '').trimStart();
    if (t.startsWith('<')) return [{ content: input }];
    let j;
    try { j = JSON.parse(t); } catch { fail('Input is neither XML nor valid JSON.'); }
    if (typeof j === 'string') fail('Unsupported input structure.');
    return toFeeds(j, depth + 1);
  }
  if (Array.isArray(input)) return input;
  if (isObj(input)) {
    if (Array.isArray(input.feeds)) return input.feeds;
    if (Array.isArray(input.articles) || Array.isArray(input.items) || typeof input.content === 'string') return [input];
  }
  return fail('Unsupported input structure: expected XML text, a feed, or {feeds:[...]}.');
}

function jsonFeed(f) {
  const list = f.articles ?? f.items;
  if (!Array.isArray(list)) fail('Feed entry has no articles array or XML content.');
  return {
    format: 'json', title: f.title, url: f.url ?? f.home_page_url ?? f.link, id: f.id ?? f.feed_url,
    articles: list.map((a) => {
      if (!isObj(a)) fail('Article entries must be objects.');
      return {
        title: a.title, id: a.id ?? a.guid, url: a.url ?? a.link,
        published: a.published ?? a.date_published ?? a.pubDate, updated: a.updated ?? a.date_modified,
        author: a.author?.name ?? a.author,
        categories: a.categories ?? a.tags, summary: a.summary ?? a.description ?? a.content_text
      };
    })
  };
}

const safeId = (v) => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).trim().slice(0, 2000);
  if (!s) return null;
  return /^[a-z][a-z0-9+.\-]*:\/\//i.test(s) ? urls(s)?.safe ?? null : plain(s);
};

function collect(input, findings) {
  const feeds = toFeeds(input);
  if (!feeds.length) fail('No feeds supplied.');
  if (feeds.length > LIMITS.feeds) fail('Too many feeds.');
  const sources = new Map(), articles = [], seen = new Map();
  let chars = 0, failed = 0;
  feeds.forEach((f, index) => {
    let parsed;
    try {
      if (!isObj(f)) fail('Feed entry must be an object.');
      if (typeof f.content === 'string') {
        if ((chars += f.content.length) > LIMITS.inputChars * 2) fail('Combined input exceeds size limit.');
        parsed = xmlFeed(f.content);
      } else parsed = jsonFeed(f);
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      failed++;
      findings.push({ severity: 'error', code: 'FEED_REJECTED', message: `Feed #${index + 1}: ${e.message}` });
      return;
    }
    if (articles.length + parsed.articles.length > LIMITS.articles) fail('Article count exceeds limit.');
    const title = plain(parsed.title), url = urls(parsed.url ?? ''), identifier = safeId(parsed.id) ?? url?.safe ?? null;
    const rawId = String(parsed.id || parsed.url || title || plain(f.name) || JSON.stringify(parsed.articles));
    const sourceId = 'src-' + hash(urls(rawId)?.key ?? rawId);
    if (!sources.has(sourceId)) sources.set(sourceId, { sourceId, title, identifier, url: url?.safe ?? null, format: parsed.format, articleCount: 0 });
    const source = sources.get(sourceId);
    for (const a of parsed.articles) {
      const u = urls(a.url ?? ''), pub = parseDate(a.published), upd = parseDate(a.updated);
      const t = plain(a.title), summary = plain(a.summary);
      const guidRaw = typeof a.id === 'string' || typeof a.id === 'number' ? String(a.id).trim() : '';
      const base = 'art-' + hash(JSON.stringify([sourceId, guidRaw || u?.key || [t, pub.ms, summary]]));
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      source.articleCount++;
      articles.push({
        record: {
          articleId: n > 1 ? `${base}-${n}` : base, sourceId, guid: safeId(a.id), title: t, url: u?.safe ?? null,
          published: iso(pub.ms), publishedStatus: pub.status, updated: iso(upd.ms), updatedStatus: upd.status,
          author: plain(a.author),
          categories: (Array.isArray(a.categories) ? a.categories : []).slice(0, LIMITS.categories).map(plain).filter(Boolean),
          summary
        },
        guid: guidRaw, urlKey: u?.key ?? null, root: u?.root ?? false, publishedMs: pub.ms,
        titleKey: words(t).trim(), bodyKey: words(summary).trim()
      });
    }
  });
  if (failed === feeds.length) fail('All supplied feeds were rejected.');
  return { sources: [...sources.values()], articles };
}

/* ---------- duplicates ---------- */
const globalGuid = (g) => /^(urn:uuid:|tag:)/i.test(g);
const keysOf = (a) => {
  const k = [];
  if (a.guid) k.push(['guid', globalGuid(a.guid) ? JSON.stringify([a.guid]) : JSON.stringify([a.record.sourceId, a.guid])]);
  if (a.urlKey) k.push(['url', a.urlKey]);
  if (a.titleKey) k.push(['title', a.titleKey]);
  return k;
};
const strongContent = (a) => a.titleKey && a.bodyKey.length >= 40;
const confirms = {
  guid: (a, b) => (a.urlKey && a.urlKey === b.urlKey) || (a.titleKey && a.titleKey === b.titleKey),
  url: (a, b) => (a.titleKey && a.titleKey === b.titleKey) ||
    (!a.root && !(a.record.sourceId === b.record.sourceId && a.guid && b.guid && a.guid !== b.guid)),
  title: (a, b) => strongContent(a) && a.bodyKey === b.bodyKey
};
const REASON = { guid: 'identifier', url: 'normalized-url', title: 'title-and-content' };

function dedupe(articles) {
  const parent = articles.map((_, i) => i), reasons = articles.map(() => new Set());
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const buckets = new Map();
  articles.forEach((a, i) => {
    for (const [type, key] of keysOf(a)) {
      const k = `${type}\n${key}`;
      if (!buckets.has(k)) buckets.set(k, { type, members: [] });
      buckets.get(k).members.push(i);
    }
  });
  for (const { type, members } of buckets.values()) {
    // Identical comparison signatures collapse first, keeping large buckets cheap.
    const reps = new Map();
    for (const i of members) {
      const a = articles[i];
      const sig = JSON.stringify([a.record.sourceId, a.guid, a.urlKey, a.titleKey, a.bodyKey]);
      const j = reps.get(sig);
      if (j === undefined) reps.set(sig, i);
      else if (confirms[type](a, articles[j])) { parent[find(i)] = find(j); reasons[i].add(REASON[type]); }
    }
    const list = [...reps.values()];
    for (let x = 1; x < list.length; x++) for (let y = 0; y < x; y++) {
      if (find(list[x]) !== find(list[y]) && confirms[type](articles[list[x]], articles[list[y]])) {
        parent[find(list[x])] = find(list[y]);
        reasons[list[x]].add(REASON[type]);
      }
    }
  }
  const groups = new Map();
  articles.forEach((_, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); });
  const unique = [], duplicateGroups = [];
  for (const idx of groups.values()) {
    const members = idx.map((i) => articles[i]);
    const rep = members.reduce((best, a) => ((a.publishedMs ?? Infinity) < (best.publishedMs ?? Infinity) ? a : best));
    unique.push({ ...rep, members });
    if (members.length > 1) duplicateGroups.push({
      groupId: 'dup-' + hash(members.map((m) => m.record.articleId).join()),
      representativeId: rep.record.articleId,
      articleIds: members.map((m) => m.record.articleId),
      sourceIds: [...new Set(members.map((m) => m.record.sourceId))],
      reasons: [...new Set(idx.flatMap((i) => [...reasons[i]]))].sort()
    });
  }
  const uncertain = [];
  for (const { type, members } of buckets.values()) {
    const roots = new Map();
    for (const i of members) if (!roots.has(find(i))) roots.set(find(i), articles[i].record.articleId);
    if (roots.size > 1) uncertain.push({ reason: `shared ${REASON[type] === 'title-and-content' ? 'title' : REASON[type]}, insufficient evidence`, articleIds: [...roots.values()] });
  }
  return { unique, duplicateGroups, uncertain };
}

/* ---------- analysis ---------- */
function options(input) {
  let o = input;
  if (typeof o === 'string' && o.trimStart().startsWith('{')) { try { o = JSON.parse(o); } catch { o = {}; } }
  return isObj(o) ? o : {};
}

function config(o) {
  const t = { ...DEFAULT_THRESHOLDS, ...(isObj(o.thresholds) ? o.thresholds : {}) };
  const thresholds = { recentDays: t.recentDays, agingDays: t.agingDays };
  if (!(Number.isFinite(t.recentDays) && Number.isFinite(t.agingDays) && t.recentDays >= 0 && t.agingDays >= t.recentDays)) fail('Invalid freshness thresholds.');
  let evalMs = null;
  if (o.evaluationDate != null && o.evaluationDate !== '') {
    const d = parseDate(o.evaluationDate, true);
    if (d.status !== 'valid') fail('Invalid evaluationDate.');
    evalMs = d.ms;
  }
  const list = (v) => (Array.isArray(v) ? v : []).slice(0, LIMITS.keywords).map(plain).filter((k) => k && words(k).trim());
  const topics = new Map();
  const add = (name, kw, interest) => {
    const n = plain(name);
    if (!n) return;
    const key = words(n);
    const t0 = topics.get(key) ?? { name: n, keywords: [], interest: false };
    t0.keywords = [...new Set([...t0.keywords, ...list(kw).map((k) => k.toLowerCase())])];
    t0.interest ||= interest;
    topics.set(key, t0);
  };
  for (const [n, kw] of Object.entries(isObj(o.categories) ? o.categories : DEFAULT_CATEGORIES)) add(n, kw, false);
  for (const i of Array.isArray(o.interests) ? o.interests : []) {
    if (typeof i === 'string') add(i, topics.get(words(i))?.keywords.length ? [] : [i], true);
    else if (isObj(i)) add(i.name, i.keywords, true);
  }
  if (topics.size > LIMITS.topics) fail('Too many topics.');
  return { thresholds, evalMs, topics: [...topics.values()] };
}

function freshness(a, { evalMs, thresholds }) {
  if (a.record.publishedStatus !== 'valid') return ['unknown', `${a.record.publishedStatus}-date`];
  if (evalMs === null) return ['unknown', 'no-evaluation-date'];
  const days = (evalMs - a.publishedMs) / 86_400_000;
  if (days < 0) return ['unknown', 'future-date'];
  return [days <= thresholds.recentDays ? 'recent' : days <= thresholds.agingDays ? 'aging' : 'stale', null];
}

function run(input, o = options(input)) {
  const findings = [], cfg = config(o);
  const { sources, articles } = collect(input, findings);
  const { unique, duplicateGroups, uncertain } = dedupe(articles);
  for (const a of articles) {
    const [f, why] = freshness(a, cfg);
    a.record.freshness = f;
    a.record.freshnessReason = why;
  }
  const title = new Map(sources.map((s) => [s.sourceId, s.title]));
  const ref = (a) => ({ articleId: a.record.articleId, sourceId: a.record.sourceId, sourceTitle: title.get(a.record.sourceId), guid: a.record.guid, title: a.record.title, url: a.record.url, published: a.record.published, freshness: a.record.freshness });
  const dist = { recent: 0, aging: 0, stale: 0, unknown: 0 }, unknownReasons = {};
  for (const a of unique) {
    dist[a.record.freshness]++;
    if (a.record.freshnessReason) unknownReasons[a.record.freshnessReason] = (unknownReasons[a.record.freshnessReason] ?? 0) + 1;
  }
  const missing = {};
  for (const f of ['title', 'guid', 'url', 'published', 'updated', 'author', 'categories', 'summary']) {
    missing[f] = articles.filter(({ record: r }) => (f === 'published' || f === 'updated' ? r[`${f}Status`] === 'missing' : !r[f]?.length)).length;
  }
  const invalidDates = articles.filter((a) => a.record.publishedStatus === 'invalid').length;
  const duplicates = articles.length - unique.length;
  const stats = {
    totalArticles: articles.length, uniqueArticles: unique.length, duplicateCount: duplicates,
    duplicateReductionPct: articles.length ? Math.round((duplicates / articles.length) * 10000) / 100 : 0,
    uncertainGroups: uncertain.length, freshness: dist, unknownReasons, missingMetadata: missing, invalidPublishedDates: invalidDates,
    publicationFrequency: sources.map((s) => {
      const dated = unique.flatMap((u) => u.members).filter((a) => a.record.sourceId === s.sourceId && a.publishedMs !== null);
      const times = [...new Map(dated.map((a) => [a.urlKey ?? a.guid ?? a.record.articleId, a.publishedMs])).values()].sort((a, b) => a - b);
      const span = times.length > 1 ? (times.at(-1) - times[0]) / 86_400_000 : 0;
      return { sourceId: s.sourceId, records: s.articleCount, distinctDated: times.length, earliest: iso(times[0] ?? null), latest: iso(times.at(-1) ?? null), perWeekInSupplied: span >= 1 ? Math.round(((times.length - 1) / span) * 700) / 100 : null };
    })
  };

  const hay = unique.map((a) => words([a.record.title, a.record.summary, ...a.record.categories].join(' ')));
  const interestKw = cfg.topics.filter((t) => t.interest).flatMap((t) => t.keywords).map(words);
  const topics = [];
  for (const t of cfg.topics) {
    const hits = [], matched = new Set();
    unique.forEach((a, i) => {
      const found = t.keywords.filter((k) => hay[i].includes(words(k)));
      if (found.length) { hits.push([a, i]); found.forEach((k) => matched.add(k)); }
    });
    if (!hits.length) continue;
    // Possible syndication (same title) counts once toward frequency and source coverage.
    const stories = new Map();
    for (const [a] of hits) if (!stories.has(a.titleKey || a.record.articleId)) stories.set(a.titleKey || a.record.articleId, a);
    const st = [...stories.values()], n = st.length, sourceCount = new Set(st.map((a) => a.record.sourceId)).size;
    const relevance = !interestKw.length ? 0.5 : t.interest ? 1 : hits.filter(([, i]) => interestKw.some((k) => hay[i].includes(k))).length / hits.length;
    const recency = st.reduce((s, a) => s + (a.record.freshness === 'recent' ? 1 : a.record.freshness === 'aging' ? 0.5 : 0), 0) / n;
    const parts = {
      relevance: Math.round(relevance * 40), recency: Math.round(recency * 25),
      frequency: Math.round((Math.min(n, 10) / 10) * 20), coverage: Math.round((Math.min(sourceCount, 5) / 5) * 15)
    };
    const kw = [...matched].sort();
    topics.push({
      topicId: 'top-' + hash(words(t.name)), topic: t.name, isInterest: t.interest,
      score: parts.relevance + parts.recency + parts.frequency + parts.coverage, scoreBreakdown: parts,
      matchedKeywords: kw, articleCount: n, sourceCount,
      supportingArticles: hits.map(([a]) => ref(a)).sort((a, b) => cmp(b.published ?? '', a.published ?? '') || cmp(a.articleId, b.articleId)).slice(0, 10),
      researchQuestion: `What do the supplied items about ${t.name} (${kw.slice(0, 3).join(', ')}) actually claim, and which claims can be checked against primary sources?`,
      nextAction: sourceCount < 2 ? 'Find an independent source before relying on this lead.'
        : recency === 0 ? 'Check whether newer material exists; no matching item is recent or aging.'
          : 'Read the supporting articles and verify their key claims against primary sources.'
    });
  }
  topics.sort((a, b) => b.score - a.score || b.isInterest - a.isInterest || cmp(a.topic, b.topic));

  if (cfg.evalMs === null) findings.push({ severity: 'warning', code: 'NO_EVALUATION_DATE', message: 'No evaluationDate supplied; freshness is unknown.' });
  if (invalidDates) findings.push({ severity: 'warning', code: 'INVALID_DATES', message: `${invalidDates} article(s) have unparseable publication dates.` });
  if (unknownReasons['future-date']) findings.push({ severity: 'warning', code: 'FUTURE_DATES', message: `${unknownReasons['future-date']} article(s) are dated after the evaluation date.` });
  return { cfg, findings, sources, articles, unique, duplicateGroups, uncertain, stats, topics, ref };
}

const ASSUMPTIONS = [
  'Dates without a timezone are read as UTC; a date-only evaluationDate means end of that day.',
  'Freshness uses publication dates only.',
  'Feeds with the same declared identifier or link are one source.'
];

function envelope(fn) {
  const base = (status, results, findings) => ({ schemaVersion: SCHEMA_VERSION, moduleId: MODULE_ID, status, results, findings, assumptions: [...ASSUMPTIONS], limitations: [...LIMITATIONS] });
  try {
    const { results, findings } = fn();
    return base(findings.some((f) => f.severity === 'error') ? 'partial' : 'ok', results, findings);
  } catch (e) {
    const message = e instanceof InputError ? e.message : 'Input could not be processed.';
    return base('error', null, [{ severity: 'error', code: 'INVALID_INPUT', message }, ...(e.details ?? [])]);
  }
}

export const inspect = (input) => envelope(() => {
  const r = run(input);
  return { findings: r.findings.filter((f) => f.code !== 'NO_EVALUATION_DATE'), results: { sources: r.sources, articles: r.articles.map((a) => a.record), missingMetadata: r.stats.missingMetadata } };
});

export const analyze = (input) => envelope(() => {
  const r = run(input);
  return {
    findings: r.findings,
    results: {
      evaluationDate: iso(r.cfg.evalMs), thresholds: r.cfg.thresholds, sources: r.sources, articles: r.articles.map((a) => a.record),
      duplicates: { groups: r.duplicateGroups, uncertain: r.uncertain }, stats: r.stats, topics: r.topics,
      opportunities: r.topics.slice(0, 5)
    }
  };
});

export const brief = (input) => envelope(() => {
  const r = run(input);
  const relevant = new Set(r.topics.flatMap((t) => t.supportingArticles.map((a) => a.articleId)));
  const recent = r.unique.filter((a) => a.record.freshness === 'recent' && relevant.has(a.record.articleId))
    .sort((a, b) => b.publishedMs - a.publishedMs).slice(0, 10)
    .map((a) => ({ ...r.ref(a), excerpt: a.record.summary?.slice(0, 240) ?? null }));
  const actions = r.topics.slice(0, 3).map((t) => `${t.topic}: ${t.nextAction}`);
  if (r.stats.freshness.unknown) actions.push(`Confirm dates for ${r.stats.freshness.unknown} article(s) with unknown freshness.`);
  if (r.uncertain.length) actions.push(`Manually review ${r.uncertain.length} uncertain duplicate group(s).`);
  const refs = new Map();
  for (const a of [...recent, ...r.topics.slice(0, 5).flatMap((t) => t.supportingArticles)]) {
    const { excerpt, ...x } = a;
    refs.set(x.articleId, x);
  }
  return {
    findings: r.findings,
    results: {
      evaluationDate: iso(r.cfg.evalMs), sourceInventory: r.sources,
      importantTopics: r.topics.slice(0, 5).map(({ topicId, topic, score, articleCount, sourceCount }) => ({ topicId, topic, score, articleCount, sourceCount })),
      recentRelevantArticles: recent,
      researchOpportunities: r.topics.slice(0, 3).map(({ topicId, topic, score, researchQuestion, nextAction }) => ({ topicId, topic, score, researchQuestion, nextAction })),
      statistics: r.stats, missingInformation: r.stats.missingMetadata,
      references: [...refs.values()],
      nextActions: actions.map((action, i) => ({ priority: i + 1, action }))
    }
  };
});

function period(side) {
  const p = side.period;
  if (!isObj(p)) return null;
  const start = parseDate(p.start), end = parseDate(p.end, true);
  if (start.ms === null || end.ms === null || end.ms <= start.ms) fail('Invalid comparison period.');
  return { start: start.ms, end: end.ms, days: Math.round((end.ms - start.ms) / 86_400_000) };
}

export const compare = (input) => envelope(() => {
  const o = options(input);
  if (o.before == null || o.after == null) fail('compare requires {before, after}.');
  const shared = Object.fromEntries(['evaluationDate', 'thresholds', 'categories', 'interests'].filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
  const opts = [o.before, o.after].map((s) => ({ ...options(s), ...shared }));
  // One topic configuration for both sides, so differences reflect data only.
  for (const k of ['categories', 'interests', 'thresholds']) {
    const v = shared[k] ?? opts[1][k] ?? opts[0][k];
    if (v !== undefined) opts[0][k] = opts[1][k] = v;
  }
  const [a, b] = [run(o.before, opts[0]), run(o.after, opts[1])];
  const sig = (u) => u.members.flatMap((m) => [
    ...(m.guid ? [`g${m.record.sourceId}\n${m.guid}`] : []),
    ...(m.urlKey && !m.root ? [`u${m.urlKey}`] : []),
    ...(strongContent(m) ? [`t${m.titleKey}\n${m.bodyKey}`] : []),
    ...(!m.guid && !m.urlKey ? [`r${m.record.articleId}`] : [])
  ].concat(m.root || (!m.guid && !m.urlKey) ? [`x${m.record.sourceId}\n${m.titleKey}`] : []));
  const old = new Set(a.unique.flatMap(sig));
  const newArticles = b.unique.filter((u) => !sig(u).some((k) => old.has(k))).map(b.ref);
  const names = (r) => new Map(r.topics.map((t) => [t.topicId, t]));
  const [ta, tb] = [names(a), names(b)];
  const [pa, pb] = [period(opts[0]), period(opts[1])];
  const comparable = Boolean(pa && pb && pa.days === pb.days);
  let topicChanges = null;
  if (comparable) {
    const count = (r, p, t) => {
      if (!t) return 0;
      const kws = r.cfg.topics.find((x) => x.name === t.topic).keywords.map(words);
      return new Set(r.unique.filter((u) => u.publishedMs !== null && u.publishedMs >= p.start && u.publishedMs <= p.end &&
        kws.some((k) => words([u.record.title, u.record.summary, ...u.record.categories].join(' ')).includes(k))).map((u) => u.titleKey || u.record.articleId)).size;
    };
    topicChanges = [...new Map([...ta, ...tb])].map(([id, t]) => {
      const before = count(a, pa, ta.get(id)), after = count(b, pb, tb.get(id));
      return { topicId: id, topic: t.topic, before, after, delta: after - before };
    }).filter((c) => c.delta).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta) || cmp(x.topic, y.topic));
  }
  const minus = (x, y) => x.filter((s) => !y.some((t) => t.sourceId === s.sourceId));
  const findings = [...a.findings, ...b.findings];
  if (!comparable) findings.push({ severity: 'info', code: 'PERIODS_NOT_EQUIVALENT', message: 'Topic frequencies not compared: supply period {start,end} of equal length on both datasets.' });
  return {
    findings,
    results: {
      newArticles, newTopics: [...tb.values()].filter((t) => !ta.has(t.topicId)).map(({ topicId, topic, articleCount }) => ({ topicId, topic, articleCount })),
      frequencyComparable: comparable, topicChanges,
      addedSources: minus(b.sources, a.sources), removedSources: minus(a.sources, b.sources),
      freshness: { before: a.stats.freshness, after: b.stats.freshness, delta: Object.fromEntries(Object.keys(a.stats.freshness).map((k) => [k, b.stats.freshness[k] - a.stats.freshness[k]])) }
    }
  };
});

/* ---------- report ---------- */
const md = (v) => String(v ?? 'unknown').replace(/[\r\n]+/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/([\\`*_[\]|#!()])/g, '\\$1');

export function toMarkdown(env) {
  const out = ['# RSS Intelligence Report', '', `Status: ${env.status}`];
  const walk = (v, depth) => {
    const pad = '  '.repeat(depth);
    for (const [k, x] of Object.entries(v)) {
      const label = Array.isArray(v) ? '' : `**${md(k)}:** `;
      if (x !== null && typeof x === 'object') {
        if (!Object.keys(x).length) out.push(`${pad}- ${label}none`);
        else { out.push(`${pad}- ${label || `item ${+k + 1}`}`); walk(x, depth + 1); }
      } else out.push(`${pad}- ${label}${md(x)}`);
    }
  };
  for (const key of ['results', 'findings', 'assumptions', 'limitations']) {
    out.push('', `## ${key[0].toUpperCase() + key.slice(1)}`, '');
    const v = env[key];
    if (v && Object.keys(v).length) walk(v, 0); else out.push('none');
  }
  return out.join('\n') + '\n';
}
