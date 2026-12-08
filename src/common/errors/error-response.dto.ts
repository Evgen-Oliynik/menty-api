import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** The body of every error response. */
export class ErrorResponse {
  @ApiProperty({ type: 'integer', example: 400 })
  statusCode!: number;

  @ApiProperty({
    description: 'Stable snake_case machine code. Branch on this.',
    example: 'validation_failed',
  })
  code!: string;

  @ApiProperty({ description: 'For humans; may change at any time.' })
  message!: string;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  details?: object;
}
