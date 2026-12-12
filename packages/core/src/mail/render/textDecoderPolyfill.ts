const NativeTextDecoder = globalThis.__thelemailTextDecoderPatched ? null : globalThis.TextDecoder;

declare global {
	// eslint-disable-next-line no-var
	var __thelemailTextDecoderPatched: boolean | undefined;
}

if (typeof globalThis !== 'undefined' && !globalThis.__thelemailTextDecoderPatched) {
	const Original = globalThis.TextDecoder;
	if (Original) {
		class WidenedTextDecoder {
			encoding: string;
			fatal: boolean;
			ignoreBOM: boolean;
			private inner: TextDecoder;

			constructor(label?: string, opts?: TextDecoderOptions) {
				this.encoding = (label || 'utf-8').toLowerCase();
				this.fatal = opts?.fatal ?? false;
				this.ignoreBOM = opts?.ignoreBOM ?? false;
				try {
					this.inner = new Original(label, opts);
				} catch {
					this.inner = new Original('windows-1252', { fatal: false });
				}
			}

			decode(input?: BufferSource, options?: TextDecodeOptions): string {
				return this.inner.decode(input, options);
			}
		}

		Object.defineProperty(WidenedTextDecoder, 'name', { value: 'TextDecoder' });
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		(globalThis as any).TextDecoder = WidenedTextDecoder;
		globalThis.__thelemailTextDecoderPatched = true;
	}
}

const NATIVE_CHARSETS = new Set([
	'utf-8',
	'utf8',
	'us-ascii',
	'ascii',
	'iso-8859-1',
	'iso-8859-2',
	'iso-8859-3',
	'iso-8859-4',
	'iso-8859-5',
	'iso-8859-6',
	'iso-8859-7',
	'iso-8859-8',
	'iso-8859-8-i',
	'iso-8859-10',
	'iso-8859-13',
	'iso-8859-14',
	'iso-8859-15',
	'iso-8859-16',
	'windows-1250',
	'windows-1251',
	'windows-1252',
	'windows-1253',
	'windows-1254',
	'windows-1255',
	'windows-1256',
	'windows-1257',
	'windows-1258',
	'koi8-r',
	'koi8-u',
	'ibm866',
	'macintosh',
	'x-mac-cyrillic',
	'gbk',
	'gb18030',
	'big5',
	'euc-jp',
	'euc-kr',
	'iso-2022-jp',
	'shift_jis',
	'shift-jis',
	'sjis',
	'utf-16',
	'utf-16le',
	'utf-16be'
]);

export function charsetDecodable(charsetLabel: string): boolean {
	const label = charsetLabel.toLowerCase().trim();
	if (!label || NATIVE_CHARSETS.has(label)) return true;
	if (!NativeTextDecoder) return false;
	try {
		new NativeTextDecoder(label);
		return true;
	} catch {
		return false;
	}
}
