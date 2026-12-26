export interface Findable {
	title: string;
	words: string;
	section: string;
}

export interface Piece {
	text: string;
	hit: boolean;
}

function fold(text: string): string {
	return Array.from(text, (char) => {
		if (char.length > 1) return char;
		const plain = char.normalize('NFD')[0].toLowerCase();
		return plain.length === 1 ? plain : char;
	}).join('');
}

const plain = (text: string) => fold(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const squeeze = (text: string) => text.replaceAll(' ', '');
const stem = (word: string) => (word.length > 3 ? word.replace(/s$/, '') : word);

function terms(query: string): string[] {
	const text = plain(query);
	return text ? text.split(' ').map(stem) : [];
}

function contains(field: string, term: string): boolean {
	return term.length > 2 ? field.includes(term) : ` ${field}`.includes(` ${term}`);
}

function score(query: string, words: string[], item: Findable): number {
	const fields = [item.title, item.words, item.section].map(plain);
	const [title] = fields;
	const whole = plain(query);
	if (title === whole) return 0;
	if (title.startsWith(whole)) return 1;
	const levels = words.map((word) => fields.findIndex((field) => contains(field, word)));
	if (!levels.includes(-1)) return 2 + levels.reduce((sum, level) => sum + level, 0) / levels.length;
	const joined = squeeze(whole);
	if (joined.length < 3) return Infinity;
	const level = fields.findIndex((field) => squeeze(field).includes(joined));
	return level === -1 ? Infinity : 5 + level;
}

export function find<T extends Findable>(query: string, items: readonly T[]): T[] {
	const words = terms(query);
	if (words.length === 0) return [];
	return items
		.map((item) => ({ item, rank: score(query, words, item) }))
		.filter(({ rank }) => rank < Infinity)
		.sort((a, b) => a.rank - b.rank)
		.map(({ item }) => item);
}

export function pieces(text: string, query: string): Piece[] {
	const folded = fold(text);
	const hits = new Array<boolean>(text.length).fill(false);
	for (const term of terms(query)) {
		for (let at = folded.indexOf(term); at !== -1; at = folded.indexOf(term, at + term.length)) {
			const starts = at === 0 || !/[\p{L}\p{N}]/u.test(folded[at - 1]);
			if (term.length > 2 || starts) hits.fill(true, at, at + term.length);
		}
	}
	const out: Piece[] = [];
	for (let i = 0; i < text.length; i++) {
		const last = out.at(-1);
		if (last && last.hit === hits[i]) last.text += text[i];
		else out.push({ text: text[i], hit: hits[i] });
	}
	return out;
}
