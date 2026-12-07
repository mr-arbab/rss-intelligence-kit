#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { inspect, analyze, brief, compare, toMarkdown, LIMITS } from '../docs/core.mjs';

const HELP = `RSS Intelligence Kit 0.1.0 — local analysis of supplied feeds

Usage:
  rss-intelligence inspect <file...>
  rss-intelligence analyze <file...>
  rss-intelligence brief <file...>
  rss-intelligence compare <before> <after>

Options:
  --date YYYY-MM-DD   evaluation date (overrides the one in a JSON file)
  --json              print the schema 1.0 envelope
  --help              show this help
`;
const die = (m) => { process.stderr.write(`Error: ${m}\n`); process.exit(2); };
const args = process.argv.slice(2), files = [];
let json = false, date;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--help' || args[i] === '-h') { process.stdout.write(HELP); process.exit(0); }
  else if (args[i] === '--json') json = true;
  else if (args[i] === '--date') date = args[++i] ?? die('--date needs a value');
  else if (args[i].startsWith('--')) die('Unknown option. See --help.');
  else files.push(args[i]);
}
const command = files.shift();
const ops = { inspect, analyze, brief, compare };
if (!Object.hasOwn(ops, command ?? '') || !files.length || (command === 'compare' && files.length !== 2)) die('Invalid arguments. See --help.');

function load(path) {
  let text;
  try {
    const s = statSync(path);
    if (!s.isFile() || s.size > LIMITS.inputChars) die(`Not a readable file within the size limit: ${basename(path)}`);
    text = readFileSync(path, 'utf8').replace(/^﻿/, '');
  } catch { die(`Cannot read file: ${basename(path)}`); }
  if (text.trimStart().startsWith('<')) return { feeds: [{ name: basename(path), content: text }] };
  try {
    const j = JSON.parse(text);
    if (j && typeof j === 'object') return Array.isArray(j) ? { feeds: j } : Array.isArray(j.feeds) ? j : { feeds: [j] };
  } catch { /* reported below */ }
  return die(`Not XML or JSON: ${basename(path)}`);
}

const loaded = files.map(load);
let input;
if (command === 'compare') input = { before: loaded[0], after: loaded[1] };
else input = loaded.length === 1 ? loaded[0] : { ...Object.assign({}, ...loaded), feeds: loaded.flatMap((l) => l.feeds) };
if (date) input.evaluationDate = date;
const result = ops[command](input);
process.stdout.write(json ? JSON.stringify(result, null, 2) + '\n' : toMarkdown(result));
process.exitCode = result.status === 'error' ? 1 : 0;
