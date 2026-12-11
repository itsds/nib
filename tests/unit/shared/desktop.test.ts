import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DESKTOP_HOST,
  DESKTOP_MAX_MESSAGE_BYTES,
  DESKTOP_PROTOCOL,
  fromHelperSchema,
  messageBytes,
  toHelperSchema,
} from '../../../src/shared/desktop';
import { OPTIONS_SECTIONS } from '../../../src/shared/constants';
import { ERROR_CODES } from '../../../src/shared/errors';
import { MODE_LABELS, REWRITE_MODES } from '../../../src/shared/modes';

interface Examples {
  fromHelper: { valid: unknown[]; invalid: unknown[] };
  toHelper: { valid: unknown[]; invalid: unknown[] };
}

const examples = JSON.parse(
  readFileSync('helper/internal/protocol/testdata/examples.json', 'utf8'),
) as Examples;
const goProtocol = readFileSync('helper/internal/protocol/protocol.go', 'utf8');
const goVersion = readFileSync('helper/internal/version/version.go', 'utf8');
const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

describe('desktop helper protocol (Phase 6b)', () => {
  it('DSK-33: every example the Go side accepts, zod accepts; every one it refuses, zod refuses', () => {
    for (const message of examples.fromHelper.valid) {
      expect(fromHelperSchema.safeParse(message).success, JSON.stringify(message)).toBe(true);
    }
    for (const message of examples.fromHelper.invalid) {
      expect(fromHelperSchema.safeParse(message).success, JSON.stringify(message)).toBe(false);
    }
    for (const message of examples.toHelper.valid) {
      expect(toHelperSchema.safeParse(message).success, JSON.stringify(message)).toBe(true);
    }
    for (const message of examples.toHelper.invalid) {
      expect(toHelperSchema.safeParse(message).success, JSON.stringify(message)).toBe(false);
    }
  });

  it('DSK-32: the protocol number, the host name and the version are the same on both sides', () => {
    expect(goProtocol).toContain(`const Version = ${DESKTOP_PROTOCOL}\n`);
    expect(goProtocol).toContain(`const HostName = "${DESKTOP_HOST}"\n`);
    expect(goVersion).toContain(`const Version = "${pkg.version}"\n`);
  });

  it('DSK-33: the size limit is 1 MB, counted in UTF-8 bytes', () => {
    expect(DESKTOP_MAX_MESSAGE_BYTES).toBe(1024 * 1024);
    expect(goProtocol).toContain('const MaxMessageBytes = 1024 * 1024\n');
    expect(messageBytes({ t: 'é' })).toBe(JSON.stringify({ t: 'x' }).length + 1);
  });

  it('DSK-32: the Go side knows every mode, Options section and error code', () => {
    for (const value of [...REWRITE_MODES, ...OPTIONS_SECTIONS, ...ERROR_CODES]) {
      expect(goProtocol, value).toContain(`"${value}"`);
    }
  });

  it('every mode has a label for the helper’s menu', () => {
    for (const mode of REWRITE_MODES) expect(MODE_LABELS[mode].length).toBeGreaterThan(0);
  });
});
