# From feed pile to research brief

*PhynixClub Explore*

A reading list is not research. The same story arrives from several places, old items sit next to new ones, and some have no date at all. RSS Intelligence Kit turns feed files you already have into a structured brief, on your own machine.

## Try it

```sh
node bin/rss-intelligence.mjs brief examples/feeds.json
```

The example data is synthetic.

1. **Remove repeats.** The same item appears with and without a tracking parameter. It is counted once, and both records stay referenced.
2. **Keep dates honest.** One note has no publication date. It is reported as unknown, not as old.
3. **Surface topics.** Keyword rules you can read and edit group the items, with a score broken into relevance, recency, frequency and source coverage.
4. **Act.** Each lead comes with a research question, a next step and the articles behind it.

## Make it yours

Add interests in the browser app, one per line: `Local agents: local, on-device`. Save a snapshot each week with a declared period, then compare two equal weeks to see what is new.

## Read the results carefully

A topic appearing often in your feeds says something about your feeds. It does not show market demand or that a claim is true. Treat each lead as a question to check against primary sources.

## Project links

- [Repository](https://github.com/mr-arbab/rss-intelligence-kit)
- [Online tool](https://mr-arbab.github.io/rss-intelligence-kit/)
- [Agent Skill](https://github.com/mr-arbab/rss-intelligence-kit/blob/main/skills/rss-intelligence-kit/SKILL.md)
- [PhynixClub Explore Resource](https://joinphynixclub.com/explore/p/be147904-359b-4e56-ae21-8852b79803f7)
