import { calculationError, nameTaken } from './segment-errors.js';

const prisma = (code: string, cause: object) => ({
  code,
  meta: { driverAdapterError: { cause } },
});

describe('Segment database errors', () => {
  it.each([
    [prisma('P2010', { originalCode: '55P03' }), 503, 'segment_busy'],
    [prisma('P2039', { originalCode: '40P01' }), 503, 'segment_busy'],
    [prisma('P2010', { originalCode: '57014' }), 504, 'segment_timeout'],
    [{ code: 'P2028' }, 504, 'segment_timeout'],
  ])('maps contention and timeouts separately', (error, status, code) => {
    expect(calculationError(error)).toMatchObject({
      status,
      response: { code },
    });
  });

  it('does not blame the rules when every connection is in use', () => {
    const p2028 = (message: string) =>
      Object.assign(new Error(message), { code: 'P2028' });
    expect(
      calculationError(
        p2028('Unable to start a transaction in the given time.'),
      ),
    ).toMatchObject({ status: 503, response: { code: 'segment_busy' } });
    expect(
      calculationError(p2028('The timeout for this transaction was 30000 ms')),
    ).toMatchObject({ status: 504 });
  });

  it('passes unexpected errors through', () => {
    const error = prisma('P2010', { originalCode: '23503' });
    expect(calculationError(error)).toBe(error);
  });

  it('reports a taken name only for the name index', () => {
    const unique = (index: string) =>
      prisma('P2002', { constraint: { index } });
    expect(nameTaken(unique('segments_publication_name_key'))).toBe(true);
    expect(nameTaken(unique('segments_pkey'))).toBe(false);
    expect(nameTaken(unique('segments_publication_id_system_key_key'))).toBe(
      false,
    );
    expect(nameTaken(undefined)).toBe(false);
  });
});
