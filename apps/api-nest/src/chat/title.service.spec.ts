import { cleanTitle, MAX_TITLE_CHARS } from './title.service.js';

// Cùng các ca với TitleServiceTest.java
describe('cleanTitle', () => {
  it('bỏ ngoặc kép, markdown và dấu câu cuối', () => {
    expect(cleanTitle('"Giá vàng hôm nay".')).toBe('Giá vàng hôm nay');
    expect(cleanTitle('**Spring Boot là gì?**')).toBe('Spring Boot là gì?');
    expect(cleanTitle('“Học Spring trong 4 tuần”')).toBe(
      'Học Spring trong 4 tuần',
    );
  });

  it('lấy dòng đầu không trống và bỏ tiền tố', () => {
    expect(cleanTitle('\n\nTitle: JWT basics\nThis chat is about...')).toBe(
      'JWT basics',
    );
    expect(cleanTitle('Tiêu đề: Tỷ giá USD')).toBe('Tỷ giá USD');
  });

  it('gộp khoảng trắng và cắt tiêu đề dài', () => {
    expect(cleanTitle('  Giá   xăng \t RON95  ')).toBe('Giá xăng RON95');
    const long = cleanTitle('a'.repeat(120))!;
    expect(long).toHaveLength(MAX_TITLE_CHARS + 1);
    expect(long.endsWith('…')).toBe(true);
  });

  it('rỗng hoặc null thì trả null', () => {
    expect(cleanTitle(null)).toBeNull();
    expect(cleanTitle('  \n "" ')).toBeNull();
  });
});
