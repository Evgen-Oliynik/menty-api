import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { ServerResponse } from 'node:http';
import { Public } from '../auth/public.decorator.js';
import { SEEDS_DIR } from '../topics/seeds-dir.js';

// No dot and no slash, so a key can never leave the icons folder.
const KEY = /^[a-z0-9-]{1,32}$/;

// Not in the contract: a client follows `iconUrl` and builds no such URL.
@ApiExcludeController()
@Public()
@Controller('source-icons')
export class SourceIconsController {
  constructor(@Inject(SEEDS_DIR) private readonly seedsDir: string) {}

  @Get(':file')
  async get(
    @Param('file') file: string,
    @Res({ passthrough: true }) response: ServerResponse,
  ): Promise<StreamableFile> {
    const key = file.endsWith('.svg') ? file.slice(0, -'.svg'.length) : '';
    const svg = KEY.test(key)
      ? await readFile(join(this.seedsDir, 'source-icons', `${key}.svg`)).catch(
          (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return null;
            throw error;
          },
        )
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
