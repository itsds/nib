import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  SERVER_URL_MESSAGES,
  checkNeedsKey,
  checkNeedsNetwork,
  isLocalServer,
  isLoopbackHost,
  isServerUrl,
  normalizeServerUrl,
  serverEndpoint,
  serverPattern,
  usesLanguageTool,
} from '../../../src/shared/engine-settings';

const ok = (typed: string) => {
  const result = normalizeServerUrl(typed);
  if (!result.ok) throw new Error(`refused ${typed}: ${result.problem}`);
  return result.url;
};
const problem = (typed: string) => {
  const result = normalizeServerUrl(typed);
  return result.ok ? null : result.problem;
};

describe('normalizeServerUrl (LTE-09)', () => {
  it('LTE-09: the forms people type become the server base', () => {
    expect(ok('http://localhost:8081')).toBe('http://localhost:8081');
    expect(ok('localhost:8081')).toBe('http://localhost:8081');
    expect(ok('  http://localhost:8081/  ')).toBe('http://localhost:8081');
    expect(ok('http://localhost:8081/v2')).toBe('http://localhost:8081');
    expect(ok('http://localhost:8081/v2/')).toBe('http://localhost:8081');
    expect(ok('http://localhost:8081/v2/check')).toBe('http://localhost:8081');
    expect(ok('http://localhost:8081/V2/languages')).toBe('http://localhost:8081');
    expect(ok('HTTP://LocalHost:8010')).toBe('http://localhost:8010');
    expect(ok('127.0.0.1:8010')).toBe('http://127.0.0.1:8010');
    expect(ok('http://[::1]:8081')).toBe('http://[::1]:8081');
    expect(ok('https://lt.example.org/languagetool/v2')).toBe(
      'https://lt.example.org/languagetool',
    );
    expect(ok('https://lt.example.org:443')).toBe('https://lt.example.org');
  });

  it('LTE-09: refuses what is not a server address, with the reason', () => {
    expect(problem('')).toBe('invalid');
    expect(problem('   ')).toBe('invalid');
    expect(problem('http://')).toBe('invalid');
    expect(problem(`http://localhost/${'a'.repeat(200)}`)).toBe('invalid');
    expect(problem('ftp://localhost:8081')).toBe('scheme');
    expect(problem('file:///etc/passwd')).toBe('scheme');
    expect(problem('javascript://alert(1)')).toBe('scheme');
    expect(problem('http://me:secret@localhost:8081')).toBe('credentials');
    expect(problem('http://localhost:8081/?token=1')).toBe('query');
    expect(problem('http://localhost:8081/#x')).toBe('query');
    expect(problem('http://localhost:8081/?')).toBe('query');
  });

  it('LTE-09: plain http only for this computer; another computer needs https', () => {
    expect(problem('http://lt.example.org')).toBe('insecure');
    expect(problem('http://192.168.1.20:8081')).toBe('insecure');
    expect(problem('http://localhost.example.org')).toBe('insecure');
    expect(ok('https://192.168.1.20:8081')).toBe('https://192.168.1.20:8081');
    expect(SERVER_URL_MESSAGES.insecure).toContain('https');
  });

  it('LTE-09: property: a normalised address normalises to itself and is a stored address', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('http://localhost', 'http://127.0.0.1', 'https://lt.example.org'),
        fc.option(fc.integer({ min: 1, max: 65535 }), { nil: undefined }),
        fc.constantFrom('', '/', '/v2', '/v2/check', '/lt', '/lt/v2/'),
        (base, port, path) => {
          const typed = `${base}${port === undefined ? '' : `:${port}`}${path}`;
          const url = ok(typed);
          expect(ok(url)).toBe(url);
          expect(isServerUrl(url)).toBe(true);
        },
      ),
    );
  });

  it('isServerUrl accepts only the stored, normalised form', () => {
    expect(isServerUrl('http://localhost:8081')).toBe(true);
    expect(isServerUrl('http://localhost:8081/')).toBe(false);
    expect(isServerUrl('localhost:8081')).toBe(false);
    expect(isServerUrl(8081)).toBe(false);
  });
});

describe('engine helpers', () => {
  it('LTE-18: this computer is localhost, 127.x.x.x or [::1]', () => {
    expect(isLoopbackHost('localhost')).toBe(true);
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(isLoopbackHost('127.1.2.3')).toBe(true);
    expect(isLoopbackHost('[::1]')).toBe(true);
    expect(isLoopbackHost('128.0.0.1')).toBe(false);
    expect(isLoopbackHost('lt.example.org')).toBe(false);
    expect(isLocalServer('http://localhost:8081')).toBe(true);
    expect(isLocalServer('https://lt.example.org')).toBe(false);
    expect(isLocalServer('not a url')).toBe(false);
  });

  it('LTE-01, LTE-16, LTE-18: what each engine needs', () => {
    expect(checkNeedsKey('claude')).toBe(true);
    expect(checkNeedsKey('languagetool')).toBe(false);
    expect(checkNeedsKey('hybrid')).toBe(false);
    expect(usesLanguageTool('claude')).toBe(false);
    expect(usesLanguageTool('hybrid')).toBe(true);
    expect(checkNeedsNetwork('claude', 'http://localhost:8081')).toBe(true);
    expect(checkNeedsNetwork('languagetool', 'http://localhost:8081')).toBe(false);
    expect(checkNeedsNetwork('hybrid', 'http://localhost:8081')).toBe(false);
    expect(checkNeedsNetwork('languagetool', 'https://lt.example.org')).toBe(true);
  });

  it('LTE-08: the access pattern covers every port of the host; the API paths', () => {
    expect(serverPattern('http://localhost:8081')).toBe('http://localhost/*');
    expect(serverPattern('https://lt.example.org/lt')).toBe('https://lt.example.org/*');
    expect(serverPattern('http://[::1]:8081')).toBe('http://[::1]/*');
    expect(serverEndpoint('http://localhost:8081', 'check')).toBe('http://localhost:8081/v2/check');
    expect(serverEndpoint('https://lt.example.org/lt', 'languages')).toBe(
      'https://lt.example.org/lt/v2/languages',
    );
  });
});
