import { langOf } from './mail.service.js';

describe('langOf', () => {
  it('đọc ngôn ngữ từ Accept-Language, mặc định tiếng Việt', () => {
    expect(langOf('en')).toBe('en');
    expect(langOf('en-US,en;q=0.9')).toBe('en');
    expect(langOf('vi')).toBe('vi');
    expect(langOf(undefined)).toBe('vi');
  });
});
