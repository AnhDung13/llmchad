import { toDisplayName } from './oauth-login.service.js';

describe('toDisplayName', () => {
  it('tên trống thì lấy phần trước @ của email', () => {
    expect(toDisplayName('   ', 'an.nguyen@example.com')).toBe('an.nguyen');
    expect(toDisplayName(null, 'an@example.com')).toBe('an');
  });

  it('bỏ khoảng trắng hai đầu', () => {
    expect(toDisplayName('  An  ', 'an@example.com')).toBe('An');
  });

  it('cắt còn 256 ký tự mà không cắt đôi emoji', () => {
    const name = 'a'.repeat(255) + '😀😀';
    const result = toDisplayName(name, 'an@example.com');
    expect(Array.from(result)).toHaveLength(256);
    expect(result.endsWith('😀')).toBe(true);
  });
});
