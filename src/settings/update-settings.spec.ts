import { updateSettingsSchema } from './update-settings.js';

const accepts = (body: unknown) => updateSettingsSchema.safeParse(body).success;

describe('updateSettingsSchema', () => {
  it.each([
    {},
    { feedMinutes: 5 },
    { feedMinutes: 15 },
    { feedMinutes: 30 },
    { deliveryTime: '00:00' },
    { deliveryTime: '09:05' },
    { deliveryTime: '19:30' },
    { deliveryTime: '23:55' },
    { feedMinutes: 5, deliveryTime: '07:45' },
    { readerTextScale: 0.875 },
    { readerTextScale: 1 },
    { readerTextScale: 1.125 },
    { readerTextScale: 1.25 },
  ])('accepts %o', (body) => {
    expect(accepts(body)).toBe(true);
  });

  it.each([
    { feedMinutes: 0 },
    { feedMinutes: 10 },
    { feedMinutes: '15' },
    { feedMinutes: null },
    { deliveryTime: '24:00' },
    { deliveryTime: '23:59' },
    { deliveryTime: '12:60' },
    { deliveryTime: '12:01' },
    { deliveryTime: '7:00' },
    { deliveryTime: '07:00:00' },
    { deliveryTime: ' 07:00' },
    { deliveryTime: '07:00\n' },
    { deliveryTime: 700 },
    { deliveryTime: null },
    { feedMinutes: 15, extra: true },
    { readerTextScale: 1.5 },
    { readerTextScale: '1' },
    { readerTextScale: null },
    [],
    'x',
  ])('rejects %o', (body) => {
    expect(accepts(body)).toBe(false);
  });
});
