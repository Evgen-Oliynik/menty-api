/// <reference lib="esnext.temporal" />
import { validate } from 'class-validator';
import { IsIanaTimeZone } from './is-iana-time-zone.js';

class Input {
  constructor(readonly timezone: unknown) {}
}
IsIanaTimeZone()(Input.prototype, 'timezone');

const errorsFor = async (zone: unknown) => validate(new Input(zone));

describe('IsIanaTimeZone', () => {
  it.each(['Europe/Kyiv', 'Europe/Kiev', 'Asia/Kolkata', 'UTC'])(
    'accepts %s',
    async (zone) => {
      expect(await errorsFor(zone)).toEqual([]);
    },
  );

  it.each(['IST', 'PST', 'US/Pacific-New', 'SystemV/PST8', '+02:00'])(
    'rejects %s, naming timezone',
    async (zone) => {
      const errors = await errorsFor(zone);
      expect(errors).toHaveLength(1);
      expect(errors[0]?.property).toBe('timezone');
    },
  );
});
