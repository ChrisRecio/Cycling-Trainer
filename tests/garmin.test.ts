import { describe, expect, it } from 'vitest';
import { readAnswer } from '../src/shared/garmin';

const result = (failures: unknown[] = []) => JSON.stringify({ detailedImportResult: { uploadId: 1, successes: [], failures } });

describe('answers from Garmin Connect', () => {
  it('knows a ride that arrived, now or earlier', () => {
    expect(readAnswer(201, result())).toEqual({ kind: 'sent' });
    expect(readAnswer(202, result())).toEqual({ kind: 'sent' });
    expect(readAnswer(409, result([{ messages: [{ code: 202, content: 'Duplicate Activity.' }] }]))).toEqual({ kind: 'sent' });
    expect(readAnswer(200, result([{ messages: [{ code: 202, content: 'Duplicate Activity.' }] }]))).toEqual({ kind: 'sent' });
  });

  it('never takes a web page for a success', () => {
    expect(readAnswer(200, '<html>Sign in</html>').kind).toBe('later');
    expect(readAnswer(200, 'null').kind).toBe('later');
    expect(readAnswer(200, '{}').kind).toBe('later');
  });

  it('tells a refused ride from trouble that passes', () => {
    expect(readAnswer(400, result([{ messages: [{ code: 1, content: 'Bad file' }] }]))).toEqual({ kind: 'refused', message: 'Garmin did not accept this ride: Bad file' });
    expect(readAnswer(200, result([{ messages: null }])).kind).toBe('refused');
    expect(readAnswer(401, '')).toEqual({ kind: 'signIn' });
    for (const status of [403, 404, 412, 429, 503]) expect(readAnswer(status, '').kind).toBe('later');
  });
});
