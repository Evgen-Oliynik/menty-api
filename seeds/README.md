# Seeds

`topics.json` feeds `pnpm seed:topics`; `sources.json` feeds `pnpm seed:sources`
(see `menty-api/README.md`). The feeds in `sources.json` are placeholders: public
feeds, each checked to answer with valid RSS or Atom when the seed was written
(2026-12-09). The `youtube_api` feeds were checked through
`https://www.youtube.com/feeds/videos.xml?channel_id=<id>`; `search:` feeds have no URL to check. The `podcast_search` feeds (source
`apple-podcasts`) search podcast episodes by term through the iTunes Search API.

## `allowsFullText: true`

None. Every source is `false`: no placeholder source was confirmed to licence
full-text reuse. Record each source set to `true` here, with its licence.
