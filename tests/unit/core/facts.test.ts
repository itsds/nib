import { describe, expect, it } from 'vitest';
import { compareFacts, extractFacts } from '../../../src/core/facts';

function kinds(text: string): [string, string][] {
  return extractFacts(text).map((fact) => [fact.kind, fact.value]);
}

describe('extractFacts', () => {
  it('RWR-05: finds links, emails and @mentions', () => {
    expect(
      kinds(
        'See https://example.com/a?id=42. Mail ann.lee@example.co.uk or ping @sam_k and www.x.org',
      ),
    ).toEqual([
      ['url', 'https://example.com/a?id=42'],
      ['url', 'www.x.org'],
      ['email', 'ann.lee@example.co.uk'],
      ['mention', '@sam_k'],
    ]);
  });

  it('RWR-05: finds money in its usual spellings, without counting the number twice', () => {
    expect(kinds('$1,200.50, €20, 5k USD, 30 euros, GBP 7 and $2 million')).toEqual([
      ['money', '$1,200.50'],
      ['money', '€20'],
      ['money', '$2 million'],
      ['money', 'GBP 7'],
      ['money', '5k USD'],
      ['money', '30 euros'],
    ]);
  });

  it('RWR-05: finds dates, times and percentages', () => {
    expect(
      kinds('On May 3rd, 2026 at 5 pm; 3 March; 2026-12-07; 12/07/26; 07.12.2026; 17:30; 4.5%'),
    ).toEqual([
      ['date', '2026-12-07'],
      ['date', '12/07/26'],
      ['date', '07.12.2026'],
      ['date', 'May 3rd, 2026'],
      ['date', '3 March'],
      ['time', '5 pm'],
      ['time', '17:30'],
      ['percent', '4.5%'],
    ]);
  });

  it('RWR-05: finds plain numbers but not parts of words or versions', () => {
    expect(
      kinds('We need 3 rooms, 1,200 chairs and the 2nd floor. Not COVID-19, mp3 or v1.2.3.'),
    ).toEqual([
      ['number', '3'],
      ['number', '1,200'],
      ['number', '2nd'],
    ]);
  });
});

describe('compareFacts', () => {
  it('RWR-05: reports facts that went missing or changed, as written', () => {
    expect(
      compareFacts(
        'Meet at 5 pm on May 3 about the $1,200 invoice. Ping @sam.',
        'Meet at 6 pm on May 3 about the invoice.',
      ),
    ).toEqual({ missing: ['@sam', '$1,200', '5 pm'], added: ['6 pm'] });
  });

  it('RWR-05: treats the same fact written another way as kept', () => {
    expect(
      compareFacts(
        'Call me at 5pm on 3 May. It costs $1200, 20 dollars off. See HTTPS://Example.com/.',
        'Call me at 5:00 PM on May 3. It costs $1,200, $20 off. See https://example.com',
      ),
    ).toEqual({ missing: [], added: [] });
  });

  it('RWR-05: morning times, 24-hour times and scaled money match their other spellings', () => {
    expect(
      compareFacts('Start 9 am, end 17:00, budget $2k.', 'Start 9:00 AM, end 5 pm, budget $2,000.'),
    ).toEqual({ missing: [], added: [] });
  });

  it('keeps nothing to report when there are no facts', () => {
    expect(compareFacts('hello there', 'Hello there!')).toEqual({ missing: [], added: [] });
  });

  it('lists a repeated fact once', () => {
    expect(compareFacts('3 and 3 and 3', 'three')).toEqual({ missing: ['3'], added: [] });
  });
});
