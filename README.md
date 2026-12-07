# RSS Intelligence Kit

Turn information streams into actionable intelligence. By [PhynixClub](https://joinphynixclub.com). Version 0.1.0.

Local, deterministic analysis of RSS, Atom and JSON feed files you supply. Node 20+, zero dependencies, no network.

## Quick start

```sh
node bin/rss-intelligence.mjs inspect examples/feed.xml
node bin/rss-intelligence.mjs analyze examples/feeds.json
node bin/rss-intelligence.mjs brief examples/feeds.json
node bin/rss-intelligence.mjs compare examples/before.json examples/after.json
node --test
```

`--json` prints the schema 1.0 envelope (default output is Markdown). `--date YYYY-MM-DD` sets the evaluation date. `--help` lists usage.

Browser app: `python3 -m http.server -d docs 8000`, then open `http://localhost:8000` (ES modules do not load from `file://`).

## Example

`examples/feeds.json` holds 5 synthetic records, one of them a duplicate:

```sh
node bin/rss-intelligence.mjs analyze examples/feeds.json --json
```

gives `totalArticles: 5`, `uniqueArticles: 4`, `duplicateCount: 1`, `duplicateReductionPct: 20`.

As a library:

```js
import { inspect, analyze, brief, compare } from './docs/core.mjs';
const report = brief({ evaluationDate: '2026-01-15', feeds: [{ content: xmlText }] });
```

## Input and normalized structure

Input is an XML string, or `{ feeds: [...], evaluationDate, thresholds, categories, interests }`. Each feed is `{ name, content: "<xml>" }` or `{ id, title, url, articles | items: [{ id | guid, title, url | link, published, updated, author, categories | tags, summary | description }] }`.

Each normalized article has: `articleId, sourceId, guid, title, url, published, publishedStatus, updated, updatedStatus, author, categories, summary, freshness, freshnessReason`. Missing values are `null`, never filled in.

## Supported feed syntax

- RSS 2.0 (`<rss version="2.0">`): channel `title`, `link`; item `title`, `guid`, `link`, `pubDate`, `dc:date`, `atom:updated`, `author`, `dc:creator`, `category`, `description`, `content:encoded`.
- Atom 1.0: feed `title`, `id`, `link`, `author`; entry `title`, `id`, `link rel="alternate"`, `published`, `updated`, `author/name`, `category`, `summary`, `content`.
- XML: UTF-8 text, namespaces, CDATA, comments, processing instructions, the five predefined entities and numeric character references.
- Dates: ISO 8601 and RFC 822 with 4-digit years. No timezone on ISO dates means UTC.

Rejected: DTDs, entity declarations, custom or HTML named entities (such as `&nbsp;` outside CDATA), malformed markup, RSS 0.9x/1.0 (RDF), other roots. Not supported: other encodings, relative URL resolution (`xml:base`). This is not universal RSS or Atom compatibility.

Limits: 5,000,000 characters per input, 10,000,000 across XML feeds, depth 32, 100,000 elements per document, 100 feeds, 5,000 articles, 20,000 characters per field.

## Deduplication

Confirmed (merged):

- Same identifier within one source (`tag:` and `urn:uuid:` identifiers apply across sources), with a matching URL or title.
- Same normalized URL, unless the URL is a site root with differing titles, or one source gives the two different identifiers and titles.
- Same normalized title and same normalized content of at least 40 characters.

Anything else sharing an identifier, URL or title is listed as **uncertain** and not merged. URL normalization drops fragments (except `#/` and `#!` routes), credentials and known tracking parameters (`utm_*`, `fbclid`, `gclid`, `dclid`, `msclkid`, `mc_cid`, `mc_eid`, `igshid`) and sorts parameters. Each group keeps all article and source IDs. Matching is transitive.

## Freshness

Age from publication date to evaluation date: recent ≤ 7 days, aging ≤ 30, otherwise stale (configurable). Missing, invalid or future dates, or no evaluation date, give `unknown`.

## Topics and scoring

Whole-word, case-insensitive keyword matching on title, summary and categories (no stemming). Seven editable default categories; `interests` add or boost topics.

Score 0–100 = relevance (40) + recency (25) + frequency (20, saturates at 10 stories) + source coverage (15, saturates at 5).

- Relevance: 1 for an interest topic, otherwise the share of its articles matching any interest; 0.5 for all if no interests.
- Recency: recent = 1, aging = 0.5, averaged.
- Duplicates and identically titled items count once, so copies do not add source coverage.

## Comparison

New articles, new topics, added and removed sources, and freshness distribution deltas. Topic frequency changes are reported only when both datasets declare `period: {start, end}` of equal length.

## Privacy

No network requests, tracking or storage. Feed content is rendered as text. Exports strip URL credentials and parameters that look sensitive (token, key, auth, session, signature and similar). This is pattern-based: review exports before sharing, especially secrets in URL paths.

## Limitations

Supplied data only. No fact checking. Keyword rules miss synonyms and context. Scores are research leads, not evidence of demand, viability or correctness.

MIT licensed.

## Release links

- [Repository](https://github.com/mr-arbab/rss-intelligence-kit)
- [Online tool](https://mr-arbab.github.io/rss-intelligence-kit/)
- [Agent Skill](https://github.com/mr-arbab/rss-intelligence-kit/blob/main/skills/rss-intelligence-kit/SKILL.md)
- [PhynixClub Explore Resource](https://joinphynixclub.com/explore/p/be147904-359b-4e56-ae21-8852b79803f7)
