import { FIXTURES } from '../model/fixtures';
import type { EmbedInput } from '../model/protocol';
import type { SourcePart } from '../model/recipe';
import { Field } from '../sqlite/types';

export const CONFORMANCE_FILE = 'search-conformance-v1.json';

export interface RecipeCase {
	name: string;
	input: EmbedInput;
}

function part(ordinal: number, field: Field, text: string, attachmentId: string | null = null, place: string | null = null): SourcePart {
	return { ordinal, field, text, attachmentId, place };
}

const RUN_ON = Array.from({ length: 700 }, (_, i) => `token${i % 37}x${i}`).join(' ');

const SCRIPT_MIX = [
	'Ciao 👋🏽 Ana, the 𝒻𝒶𝓃𝒸𝓎 brochure is attached… did it arrive?',
	'会議は明日の午前十時です。資料を確認してください！',
	'Встреча переносится на пятницу. Подтвердите, пожалуйста?',
	'مرحبا، هل وصلت الفاتورة؟ شكرا.'
].join('\r\n 　\r\n');

const WHITESPACE = '﻿  Leading space and a tab\tinside. Line separator here.\n \n«Quoted sentence.» Next one? Then: (parens.) Last';

export const RECIPE_CASES: RecipeCase[] = [
	...Object.entries(FIXTURES).map(([name, input]) => ({ name, input })),
	{ name: 'scripts', input: { subject: 'Mixed scripts 🌍 and 𝒻𝒶𝓃𝒸𝓎 letters', parts: [part(1, Field.body, SCRIPT_MIX)] } },
	{ name: 'whitespace', input: { subject: null, parts: [part(1, Field.body, WHITESPACE)] } },
	{ name: 'runOn', input: { subject: 'One very long sentence', parts: [part(1, Field.body, RUN_ON)] } },
	{
		name: 'fields',
		input: {
			subject: 'Contract renewal',
			parts: [
				part(1, Field.subject, 'Contract renewal'),
				part(2, Field.body, 'Please sign the renewal by Monday.\n\nThe new rate starts in March.'),
				part(3, Field.quoted, 'On Friday you wrote:\n> Can we renew early?'),
				part(4, Field.signature, '--\nIsla Calloway\nCalloway & Daughters'),
				part(5, Field.attachmentName, 'renewal.pdf'),
				part(6, Field.attachmentText, 'Page one of the renewal agreement.', 'att-1', 'page 1'),
				part(7, Field.attachmentText, 'Page two lists the payment schedule.', 'att-1', 'page 2'),
				part(8, Field.attachmentText, 'A separate rate card.', 'att-2', null),
				part(9, Field.body, '   \n\t  '),
				part(10, Field.identifier, 'INV-2026-0042')
			]
		}
	},
	{
		name: 'duplicates',
		input: {
			subject: null,
			parts: [
				part(1, Field.body, 'Lunch is at noon on the terrace.'),
				part(2, Field.quoted, 'Lunch is at noon on the terrace.'),
				part(3, Field.body, 'Lunch is at noon on the terrace.\n\nBring a jacket.')
			]
		}
	},
	{
		name: 'tooMany',
		input: { subject: null, parts: Array.from({ length: 1025 }, (_, i) => part(i + 1, Field.body, `Distinct note number ${i} about item ${i * 7}.`)) }
	}
];

export const QUERIES: string[] = [
	'refund for the Lisbon flight',
	'reembolso do voo',
	'счёт за аренду',
	'hiring plans',
	'会議の資料',
	'👋🏽 hello',
	Array.from({ length: 600 }, (_, i) => `word${i}`).join(' ')
];

export const HALF_INPUTS: number[] = [
	0x00000000, 0x80000000, 0x3f800000, 0xbf800000, 0x477fe000, 0x477ff000, 0x477fefff, 0x47800000, 0x7f800000, 0xff800000, 0x7fc00000, 0x7f800001,
	0x38800000, 0x387fc000, 0x33800000, 0x33000000, 0x33000001, 0x32ffffff, 0x337fffff, 0x3f801000, 0x3f803000, 0x3f800fff, 0x3f801001, 0x3dcccccd,
	0xbe99999a, 0x3eaaaaab, 0x3d000000, 0x00000001, 0x0f800000
];

export const DIGEST_CASES: [number, string][][] = [
	[],
	[[Field.body, 'plain ascii']],
	[
		[Field.body, 'quote " backslash \\ slash / tab \t newline \n cr \r'],
		[Field.quoted, 'controls \u0000 \u0001 \u001f \u007f \b \f'],
		[Field.signature, 'unicode é ü ß 中文     😀 <tag> & amp'],
		[Field.attachmentText, '']
	]
];

export const LABELS = {
	exact: 'x'.repeat(256),
	over: 'x'.repeat(257),
	astralExact: '😀'.repeat(128),
	astralOver: '😀'.repeat(128) + 'x'
};
