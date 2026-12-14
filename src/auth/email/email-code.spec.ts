import { codeEmail } from './code-email.template.js';
import { createEmailCode, hashEmailCode } from './email-code.js';

describe('email code', () => {
  it('is six digits, leading zeros kept', () => {
    // About one in ten starts with a zero, so 500 surely include one.
    const codes = Array.from({ length: 500 }, createEmailCode);

    expect(codes.filter((code) => !/^\d{6}$/.test(code))).toEqual([]);
    expect(codes.some((code) => code.startsWith('0'))).toBe(true);
  });

  it('is kept as its SHA-256', () => {
    expect(hashEmailCode('123456')).toBe(
      '8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92',
    );
  });

  it('is in the subject, the text and the HTML of the email', () => {
    expect(codeEmail('ada@example.com', '012345')).toEqual({
      to: 'ada@example.com',
      subject: 'Your Menty code: 012345',
      text: "Your code is 012345. It works for 10 minutes. If you didn't ask for it, ignore this email.",
      html: "<p>Your code is <strong>012345</strong>. It works for 10 minutes. If you didn't ask for it, ignore this email.</p>",
    });
  });
});
