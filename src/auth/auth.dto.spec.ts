import { createValidationPipe } from '../common/errors/validation.pipe.js';
import { AnonymousSignInRequest } from './auth.dto.js';

const valid = {
  platform: 'ios',
  appVersion: '1.0.0',
  osVersion: '19.2',
  timezone: 'Europe/Kyiv',
  locale: 'en-US',
};

const validate = (body: object): Promise<unknown> =>
  createValidationPipe().transform(body, {
    type: 'body',
    metatype: AnonymousSignInRequest,
  });

describe('AnonymousSignInRequest', () => {
  it.each(['Europe/Kyiv', 'Asia/Kolkata', 'America/Sao_Paulo', 'UTC'])(
    'accepts the zone %s',
    async (timezone) => {
      await expect(validate({ ...valid, timezone })).resolves.toMatchObject({
        timezone,
      });
    },
  );

  it.each([
    ['timezone', 'Mars/Olympus_Mons'],
    ['timezone', '+02:00'],
    ['timezone', ''],
    ['timezone', undefined],
    ['platform', 'web'],
    ['platform', undefined],
    ['appVersion', ''],
    ['appVersion', 'x'.repeat(33)],
    ['osVersion', 19],
    ['osVersion', 'x'.repeat(33)],
    ['locale', undefined],
    ['locale', 'x'.repeat(17)],
    ['isAnonymous', false],
  ])('rejects %s = %o', async (field, value) => {
    await expect(validate({ ...valid, [field]: value })).rejects.toMatchObject({
      response: {
        code: 'validation_failed',
        details: { fields: { [field]: expect.anything() as unknown } },
      },
    });
  });
});
