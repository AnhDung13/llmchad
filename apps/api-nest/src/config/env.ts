// Biến môi trường bắt buộc. Thiếu thì app dừng ngay lúc khởi động, giống Spring báo lỗi khi không resolve được ${...}.
const REQUIRED = [
  'DATABASE_URL',
  'JWT_SECRET',
  'LLM_BASE_URL',
  'LLM_API_KEY',
  'LLM_MODEL',
] as const;

export function validateEnv(config: Record<string, unknown>) {
  const missing = REQUIRED.filter((key) => !config[key]);
  if (missing.length > 0) {
    throw new Error(`Thiếu biến môi trường: ${missing.join(', ')}`);
  }
  return config;
}
