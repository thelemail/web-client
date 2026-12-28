import { bytesToHex, concatBytes, utf8 } from '../../directory/tlog/bytes';

const HEX = /^(?:[0-9a-fA-F]{2})*$/;

export class Buffer extends Uint8Array {
	static override from(source: string | ArrayLike<number>, encoding: 'utf8' | 'hex' | unknown = 'utf8'): Buffer {
		if (typeof source !== 'string') return new Buffer(source);
		if (encoding !== 'hex') return new Buffer(utf8(source));
		if (!HEX.test(source)) throw new TypeError('invalid hex');
		return new Buffer(source.match(/../g)?.map((pair) => parseInt(pair, 16)) ?? []);
	}

	static concat(parts: Uint8Array[]): Buffer {
		return new Buffer(concatBytes(...parts));
	}

	override toString(encoding = 'utf8'): string {
		return encoding === 'hex' ? bytesToHex(this) : new TextDecoder('utf-8', { fatal: true }).decode(this);
	}
}
