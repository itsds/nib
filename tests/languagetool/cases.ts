import type { Dialect, Formality } from '../../src/shared/settings';

/**
 * Texts whose LanguageTool replies are recorded in `replies/` (task 6c.2).
 * Unit tests map these replies; the E2E fake server serves them. Re-record
 * them against a real server with `npm run record:languagetool`.
 */
export interface RecordedCase {
  name: string;
  text: string;
  /** The text before a part of a long paragraph, sent with it (LTE-15). */
  contextBefore?: string;
  dialect: Dialect;
  formality: Formality;
}

export const CASES: readonly RecordedCase[] = [
  {
    name: 'basic',
    text: 'I has a apple and teh car is red.',
    dialect: 'en-US',
    formality: 'neutral',
  },
  {
    name: 'clean',
    text: 'This sentence is perfectly fine.',
    dialect: 'en-US',
    formality: 'neutral',
  },
  {
    name: 'names',
    text: 'We met Priyanka and Xiaoming at KubeCon with the GPT4 team from OpenAI and the NASA folks.',
    dialect: 'en-US',
    formality: 'neutral',
  },
  {
    name: 'french',
    text: 'Je suis allé au marché hier soir avec mes amis.',
    dialect: 'en-US',
    formality: 'neutral',
  },
  {
    name: 'hinglish',
    text: 'Kal main office nahi aa paunga, bahut kaam hai yaar.',
    dialect: 'en-US',
    formality: 'neutral',
  },
  {
    name: 'chat-casual',
    text: 'i dont know lol, gonna go now btw. it was teh best day',
    dialect: 'en-US',
    formality: 'casual',
  },
  {
    name: 'chat-neutral',
    text: 'i dont know lol, gonna go now btw. it was teh best day',
    dialect: 'en-US',
    formality: 'neutral',
  },
  {
    name: 'formal',
    text: 'He said "hello" -- and then left... It was 5 x 3 = 15 and we were very very happy.',
    dialect: 'en-US',
    formality: 'formal',
  },
  {
    name: 'formal-neutral',
    text: 'He said "hello" -- and then left... It was 5 x 3 = 15 and we were very very happy.',
    dialect: 'en-US',
    formality: 'neutral',
  },
  {
    name: 'british-en-US',
    text: 'The colour of the centre is grey, said the organisation.',
    dialect: 'en-US',
    formality: 'neutral',
  },
  {
    name: 'british-en-GB',
    text: 'The colour of the centre is grey, said the organisation.',
    dialect: 'en-GB',
    formality: 'neutral',
  },
  {
    name: 'american-en-IN',
    text: 'The color of the center is gray, said the organization.',
    dialect: 'en-IN',
    formality: 'neutral',
  },
  {
    name: 'spacing',
    text: 'Hello ,world.This is  a test .',
    dialect: 'en-US',
    formality: 'neutral',
  },
  {
    name: 'emoji',
    text: "I can't believe it's 5pm already!! Lets go 😀 to teh park.",
    dialect: 'en-US',
    formality: 'neutral',
  },
  {
    name: 'split',
    contextBefore: 'This is the first sentence of a long paragraph that teh writer wrote. ',
    text: 'Then he has went home and forgot his keys.',
    dialect: 'en-US',
    formality: 'neutral',
  },
  {
    name: 'style',
    text: 'Please kindly revert back at the earliest. We will discuss about it.',
    dialect: 'en-US',
    formality: 'neutral',
  },
  { name: 'repeat', text: 'I think the the plan is good.', dialect: 'en-US', formality: 'neutral' },
  {
    name: 'jargon',
    text: 'Our frobnicator handles teh widgets nicely.',
    dialect: 'en-US',
    formality: 'neutral',
  },
];
