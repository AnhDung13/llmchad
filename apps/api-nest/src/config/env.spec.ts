import { validateEnv } from './env.js';

const FULL = {
  DATABASE_URL: 'postgres://x',
  JWT_SECRET: 'abc',
  LLM_BASE_URL: 'https://llm',
  LLM_API_KEY: 'key',
  LLM_MODEL: 'model',
};

describe('validateEnv', () => {
  it('trả lại config khi đủ biến bắt buộc', () => {
    expect(validateEnv(FULL)).toBe(FULL);
  });

  it('báo tên các biến còn thiếu', () => {
    const { JWT_SECRET: _, LLM_MODEL: __, ...partial } = FULL;
    expect(() => validateEnv(partial)).toThrow('JWT_SECRET, LLM_MODEL');
  });
});
