import { mnemonicToEntropy } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { b64encode } from '../productkeys/encoding';
import { refuse } from './errors';

export const PHRASE_WORDS = 24;
export const SHORT_PHRASE_WORDS = 12;

export function phraseWords(phrase: string): string[] {
	return phrase.toLowerCase().split(/\s+/).filter(Boolean);
}

export function decodePhrase(phrase: string): Uint8Array {
	const words = phraseWords(phrase);
	if (words.length !== PHRASE_WORDS) refuse('phrase', 'number of words');
	try {
		return mnemonicToEntropy(words.join(' '), wordlist);
	} catch {
		refuse('phrase');
	}
}

export function onlineSecret(phrase: string): string {
	const entropy = decodePhrase(phrase);
	try {
		return b64encode(entropy);
	} finally {
		entropy.fill(0);
	}
}

export function loginSecret(phrase: string): string {
	const words = phraseWords(phrase);
	return words.length === SHORT_PHRASE_WORDS ? words.join(' ') : onlineSecret(phrase);
}
