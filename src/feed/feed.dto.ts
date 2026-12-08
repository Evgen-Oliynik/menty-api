import { ApiProperty } from '@nestjs/swagger';

export class FeedTodayResponse {
  @ApiProperty({ type: String, enum: ['waiting'] })
  status!: 'waiting';

  @ApiProperty({
    format: 'date',
    example: '2026-10-16',
    description: "Today in the user's time zone",
  })
  localDate!: string;

  @ApiProperty({
    example: '18:00',
    description: "`HH:MM` in the user's time zone",
  })
  deliveryTime!: string;

  @ApiProperty({
    format: 'date-time',
    example: '2026-10-16T15:00:00.000Z',
    description: 'The next time the clock reads `deliveryTime`',
  })
  deliversAt!: string;
}
