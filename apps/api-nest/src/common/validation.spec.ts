import { RegisterSchema } from '../auth/auth.dto.js';
import { AppException } from './app-exception.js';
import { PagingPipe } from './paging.js';
import { ZodPipe } from './validation.js';

function keyOf(fn: () => unknown): string | null {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(AppException);
    return (e as AppException).key;
  }
  throw new Error('không ném lỗi');
}

describe('ZodPipe', () => {
  const pipe = new ZodPipe(RegisterSchema);
  const valid = {
    email: 'an@x.com',
    password: 'matkhau123',
    displayName: 'An',
  };

  it('trả body đã kiểm tra', () => {
    expect(pipe.transform(valid)).toEqual(valid);
  });

  it('thiếu body hoặc body không phải object → malformedJson', () => {
    expect(keyOf(() => pipe.transform(undefined))).toBe(
      'validation.malformedJson',
    );
    expect(keyOf(() => pipe.transform([]))).toBe('validation.malformedJson');
  });

  it('trả key của trường lỗi đầu tiên', () => {
    expect(keyOf(() => pipe.transform({ ...valid, email: '' }))).toBe(
      'validation.required',
    );
    expect(keyOf(() => pipe.transform({ ...valid, email: 'abc' }))).toBe(
      'validation.emailInvalid',
    );
    expect(keyOf(() => pipe.transform({ ...valid, password: 'short' }))).toBe(
      'validation.passwordTooShort',
    );
    expect(
      keyOf(() => pipe.transform({ ...valid, displayName: 'a'.repeat(257) })),
    ).toBe('validation.displayNameTooLong');
    expect(keyOf(() => pipe.transform({ email: 'abc' }))).toBe(
      'validation.emailInvalid',
    );
  });

  it('thiếu trường → required, sai kiểu → malformedJson', () => {
    expect(keyOf(() => pipe.transform({ ...valid, password: undefined }))).toBe(
      'validation.required',
    );
    expect(keyOf(() => pipe.transform({ ...valid, password: 12345678 }))).toBe(
      'validation.malformedJson',
    );
  });
});

describe('PagingPipe', () => {
  const pipe = new PagingPipe();

  it('mặc định page 1, size 20', () => {
    expect(pipe.transform({})).toEqual({ page: 1, size: 20 });
    expect(pipe.transform({ page: '3', size: '5' })).toEqual({
      page: 3,
      size: 5,
    });
  });

  it('ngoài khoảng hoặc không phải số', () => {
    expect(keyOf(() => pipe.transform({ page: '0' }))).toBe(
      'validation.pageInvalid',
    );
    expect(keyOf(() => pipe.transform({ size: '1000' }))).toBe(
      'validation.pageSizeInvalid',
    );
    expect(keyOf(() => pipe.transform({ size: 'abc' }))).toBe(
      'validation.argumentTypeMismatch',
    );
  });
});
