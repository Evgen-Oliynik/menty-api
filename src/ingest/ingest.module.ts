import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { DB, type Db } from '../db/db.module.js';
import { DbApiQuota } from './connectors/api-quota.js';
import { PodcastSearchConnector } from './connectors/podcast-search.connector.js';
import { RssConnector } from './connectors/rss.connector.js';
import { YoutubeConnector } from './connectors/youtube.connector.js';
import { BackfillTopicService } from './backfill-topic.service.js';
import { BackfillTopicWorker } from './backfill-topic.worker.js';
import { IngestTickService } from './ingest-tick.service.js';
import { IngestTickWorker } from './ingest-tick.worker.js';
import { CONNECTORS, IngestFeedService } from './ingest-feed.service.js';
import { IngestFeedWorker } from './ingest-feed.worker.js';

@Module({
  providers: [
    {
      provide: CONNECTORS,
      inject: [DB, ConfigService],
      useFactory: (db: Db, config: ConfigService<Env, true>) => ({
        rss: new RssConnector(),
        podcast_search: new PodcastSearchConnector(),
        youtube_api: new YoutubeConnector(
          new DbApiQuota(
            db,
            config.get('YOUTUBE_DAILY_UNITS', { infer: true }),
          ),
          config.get('YOUTUBE_API_KEY', { infer: true }),
        ),
      }),
    },
    IngestFeedService,
    IngestFeedWorker,
    BackfillTopicService,
    BackfillTopicWorker,
    IngestTickService,
    IngestTickWorker,
  ],
  exports: [IngestFeedService],
})
export class IngestModule {}
