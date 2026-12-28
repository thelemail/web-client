import { fileURLToPath } from 'node:url';
import { build, type Plugin, type Rolldown } from 'vite';

const ID = 'virtual:tuf-metadata';
const RESOLVED = `\0${ID}`;
const source = (name: string) => fileURLToPath(new URL(`../packages/core/src/policy/tuf/${name}.ts`, import.meta.url));

let bundled: Promise<string> | undefined;

async function bundle(): Promise<string> {
	const output = (await build({
		configFile: false,
		envFile: false,
		logLevel: 'error',
		resolve: {
			alias: ['crypto', 'util', 'minimatch'].map((name) => ({ find: new RegExp(`^${name}$`), replacement: source(name) }))
		},
		build: {
			write: false,
			minify: false,
			target: 'esnext',
			lib: { entry: source('entry'), formats: ['es'] },
			rolldownOptions: { external: /^@noble\//, transform: { inject: { Buffer: [source('buffer'), 'Buffer'] } } }
		}
	})) as Rolldown.RolldownOutput[];
	const chunks = output[0].output;
	if (chunks.length !== 1 || chunks[0].type !== 'chunk') {
		throw new Error('TUF metadata code must be one module');
	}
	return chunks[0].code;
}

export function tufMetadata(): Plugin {
	return {
		name: 'tuf-metadata',
		resolveId: (id) => (id === ID ? RESOLVED : undefined),
		load(id) {
			if (id !== RESOLVED) return;
			bundled ??= bundle();
			return bundled;
		}
	};
}
