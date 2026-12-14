# Seeds

`topics.json` feeds `pnpm seed:topics`; `sources.json` feeds `pnpm seed:sources`
(see `menty-api/README.md`). The feeds in `sources.json` are placeholders: public
feeds, each checked to answer with valid RSS or Atom when the seed was written
(2026-12-09; The Verge's section feeds and the BBC and ScienceDaily feeds rechecked
2026-12-14). The `youtube_api` feeds are searches only, no channels: a search has
no URL to check, and its results come by relevance. The `podcast_search` feeds (source
`apple-podcasts`) search podcast episodes by term through the iTunes Search API.

## `general: true`

A feed with `"general": true` is its source's front page or all-news feed, not
one of its topic feeds. The default is `false`. Set it when the feed mixes
whatever the source publishes that day, hard news included: a user whom news
drains gets such a feed's posts only when they are strongly about a topic they
follow. A feed about one subject stays `false`, even from a news source.

## `allowsFullText: true`

None. Every source is `false`: no placeholder source was confirmed to licence
full-text reuse. Record each source set to `true` here, with its licence.
