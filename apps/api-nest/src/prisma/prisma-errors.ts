import { Prisma } from '../generated/prisma/client.js';

/** Vi phạm UNIQUE (P2002), tương đương DuplicateKeyException của Spring */
export function isUniqueViolation(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
  );
}
