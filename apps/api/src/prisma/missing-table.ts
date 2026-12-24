import { ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import { apiError, HttpErrorFilter } from '../common/errors.js';
import { Prisma } from '../generated/prisma/client.js';

/**
 * Whether a query failed because its table doesn't exist yet. A deploy starts the new
 * code shortly before the database migration runs.
 */
export function isMissingTable(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (err.code === 'P2021') return true;
  // Raw queries: the database's own code (undefined_table).
  return err.code === 'P2010' && JSON.stringify(err.meta ?? {}).includes('42P01');
}

/** Answers "try again in a minute" on routes whose tables are still being created. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class MissingTableFilter implements ExceptionFilter {
  private readonly errors = new HttpErrorFilter();

  catch(exception: unknown, host: ArgumentsHost) {
    this.errors.catch(
      isMissingTable(exception)
        ? apiError(
            503,
            'updating',
            'Publinn is being updated. Try again in a few minutes.',
          )
        : exception,
      host,
    );
  }
}
