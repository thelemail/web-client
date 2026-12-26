import { describe, expect, it } from 'vitest';
import { find, pieces } from './find';

const items = [
	{ title: 'Signature', words: 'footer sign off', section: 'Writing & sending' },
	{ title: 'Passkeys and two-step sign-in', words: '2fa mfa two factor', section: 'Sign-in & recovery' },
	{ title: 'Recovery phrase', words: 'forgot reset backup', section: 'Sign-in & recovery' },
	{ title: 'Labels', words: 'tag category color', section: 'Folders & labels' },
	{ title: 'Folders', words: 'organize move', section: 'Folders & labels' },
	{ title: 'Schlüssel für Größen', words: 'öffentlich', section: 'Datenschutz' }
];
const titles = (query: string) => find(query, items).map((item) => item.title);

describe('settings search', () => {
	it('returns nothing for an empty or blank query', () => {
		expect(titles('')).toEqual([]);
		expect(titles('  - ')).toEqual([]);
	});

	it('ranks title matches above keyword and section matches', () => {
		expect(titles('sign')[0]).toBe('Signature');
		expect(titles('labels')).toEqual(['Labels', 'Folders']);
		expect(titles('recovery')[0]).toBe('Recovery phrase');
	});

	it('needs every word to match somewhere', () => {
		expect(titles('recovery backup')).toEqual(['Recovery phrase']);
		expect(titles('recovery banana')).toEqual([]);
	});

	it('ignores case, accents, punctuation and plurals', () => {
		expect(titles('TAGS')).toEqual(['Labels']);
		expect(titles('schlussel')).toEqual(['Schlüssel für Größen']);
		expect(titles('Öffentlich')).toEqual(['Schlüssel für Größen']);
	});

	it('finds compound words however they are split', () => {
		for (const query of ['pass key', 'pass-key', 'passkey', 'two-factor', 'twofactor']) {
			expect(titles(query)).toEqual(['Passkeys and two-step sign-in']);
		}
	});

	it('matches short words only at the start of a word', () => {
		expect(titles('ke')).toEqual([]);
		expect(titles('2f')).toEqual(['Passkeys and two-step sign-in']);
	});
});

describe('match highlighting', () => {
	it('marks the matched letters and keeps the original text', () => {
		expect(pieces('Schlüssel', 'SCHLU')).toEqual([
			{ text: 'Schlü', hit: true },
			{ text: 'ssel', hit: false }
		]);
		expect(pieces('Größe', 'große').map((p) => p.text).join('')).toBe('Größe');
	});

	it('leaves text without a match in one piece', () => {
		expect(pieces('Theme', 'dark')).toEqual([{ text: 'Theme', hit: false }]);
	});
});
