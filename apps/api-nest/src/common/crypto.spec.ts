import { normalizeEmail, randomCode, safeEqual, sha256 } from './crypto.js';

describe('crypto', () => {
  it('sha256 ra Base64 URL-safe không padding như HashUtils.java', () => {
    // SHA-256("abc") = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
    expect(sha256('abc')).toBe('ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0');
    expect(sha256('x')).toHaveLength(43);
  });

  it('randomCode chỉ gồm chữ và số, đúng độ dài', () => {
    expect(randomCode(32)).toMatch(/^[0-9A-Za-z]{32}$/);
  });

  it('safeEqual so sánh đúng cả khi khác độ dài', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });

  it('normalizeEmail bỏ khoảng trắng và về chữ thường', () => {
    expect(normalizeEmail('  An@Example.COM ')).toBe('an@example.com');
  });
});
