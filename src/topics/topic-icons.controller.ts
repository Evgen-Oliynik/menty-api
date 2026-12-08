import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { ServerResponse } from 'node:http';
import { Public } from '../auth/public.decorator.js';
import { TopicsService } from './topics.service.js';

// Not in the contract: a client follows `iconUrl` and builds no such URL.
@ApiExcludeController()
@Public()
@Controller('topic-icons')
export class TopicIconsController {
  constructor(private readonly topics: TopicsService) {}

  @Get(':file')
  async get(
    @Param('file') file: string,
    @Res({ passthrough: true }) response: ServerResponse,
  ): Promise<StreamableFile> {
    const svg = file.endsWith('.svg')
      ? await this.topics.icon(file.slice(0, -'.svg'.length))
      : null;
    if (!svg) throw new NotFoundException();
    // Not `@Header()`, which would let a client cache the 404 too.
    response.setHeader('Cache-Control', 'public, max-age=86400');
    return new StreamableFile(svg, {
      type: 'image/svg+xml',
      length: svg.length,
    });
  }
}
