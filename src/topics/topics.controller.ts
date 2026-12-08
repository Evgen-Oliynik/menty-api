import { Controller, Get, Req } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { TopicResponse } from './topics.dto.js';
import { TopicsService } from './topics.service.js';

/** The parts of Express's request that name the server the client called. */
interface CalledServer {
  protocol: string;
  host: string;
}

@Controller('topics')
export class TopicsController {
  constructor(private readonly topics: TopicsService) {}

  @Get()
  @ApiOkResponse({ type: [TopicResponse] })
  list(@Req() request: CalledServer): Promise<TopicResponse[]> {
    // From the request, so the URL works for whichever address the client
    // reached (simulator, emulator, a proxy named by `TRUST_PROXY_HOPS`).
    return this.topics.list(
      `${request.protocol}://${request.host}/topic-icons`,
    );
  }
}
