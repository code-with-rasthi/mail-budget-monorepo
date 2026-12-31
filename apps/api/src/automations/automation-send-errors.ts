import { MailConnectionError, MailMessageError, MailProviderError, MailTimeoutError } from '@nestjs/mail';

/**
 * retry: refused for now. account: refused because of our account or its credentials, so every
 * other email would be too. rejected: refused for good. unknown: it may have been sent.
 */
type SendFailure = { kind: 'retry' | 'account' | 'rejected' | 'unknown'; error: string };

const WORDS = {
  retry: 'The provider didn’t take the email. It can be tried again.',
  account: 'The provider refused our account or its credentials.',
  rejected: 'The provider refused the email.',
  unknown: 'No clear answer from the provider.',
};
const THROTTLING = ['TooManyRequestsException', 'LimitExceededException', 'ThrottlingException', 'Throttling', 'RequestThrottled'];
const ACCOUNT = ['AccountSuspendedException', 'SendingPausedException', 'MailFromDomainNotVerifiedException'];
const REJECTED = ['MessageRejected', 'BadRequestException', 'NotFoundException'];
const KNOWN_CODES = new Set([...THROTTLING, ...ACCOUNT, ...REJECTED]);
/** Answers that say no. A server error can follow an email that was accepted, so 5xx isn't one. */
const REFUSED = new Set([400, 401, 403, 404, 413, 422, 429]);
const NEVER_CONNECTED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);
/** These also happen to a connection that was open, so only while connecting. */
const NO_ROUTE = new Set(['ENETUNREACH', 'EHOSTUNREACH']);
const NO_CREDENTIALS = new Set(['CredentialsProviderError', 'TokenProviderError', 'ProviderError']);

/**
 * What a failed handover means for an automation email. Stricter than `certainlyNotSent`, the rule
 * of newsletters and welcome emails: only what is listed here counts as not sent. `error` is saved
 * and logged, so it never has the provider's own words, which can hold the reader's address.
 */
export function sendFailure(err: unknown): SendFailure {
  const failure = (kind: SendFailure['kind'], code: string) => ({ kind, error: `${code}: ${WORDS[kind]}` });
  if (err instanceof MailProviderError) {
    const code = KNOWN_CODES.has(err.providerCode ?? '') ? err.providerCode! : `HTTP ${err.code}`;
    if (!REFUSED.has(err.code)) return failure('unknown', code);
    if (err.code === 401 || err.code === 403 || ACCOUNT.includes(code)) return failure('account', code);
    return failure(err.permanent ? 'rejected' : 'retry', code);
  }
  if (err instanceof MailMessageError) return failure('rejected', 'MailMessageError');
  if (err instanceof MailTimeoutError) return failure('unknown', 'MailTimeoutError');
  if (err instanceof MailConnectionError) {
    const cause = err.cause as { code?: string; syscall?: string; cause?: { code?: string; syscall?: string } } | undefined;
    const { code = '', syscall } = cause?.cause ?? cause ?? {};
    const before = NEVER_CONNECTED.has(code) || (NO_ROUTE.has(code) && syscall === 'connect');
    return before ? failure('retry', code) : failure('unknown', 'MailConnectionError');
  }
  if (err instanceof Error && NO_CREDENTIALS.has(err.name)) return failure('account', err.name);
  return failure('unknown', 'Unexpected error');
}

/** For our own errors: their messages can hold what was being saved. */
export function errorName(err: unknown) {
  if (!(err instanceof Error)) return 'Unexpected error';
  const { code } = err as { code?: unknown };
  return typeof code === 'string' && /^\w{1,40}$/.test(code) ? `${err.name} ${code}` : err.name;
}
