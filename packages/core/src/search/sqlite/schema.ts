import type { Database } from '@thelemail/sqlite-wasm';
import { ANALYZER_VERSION } from './analysis';

const WORDS = "tokenize = 'unicode61 remove_diacritics 2'";
const TRIGRAMS = "tokenize = 'trigram case_sensitive 0 remove_diacritics 1'";
const CONTENTLESS = "content = '', contentless_delete = 1, contentless_unindexed = 1";

export const MIGRATIONS: readonly string[] = [
	`
	CREATE TABLE meta (
		key TEXT PRIMARY KEY,
		value INTEGER NOT NULL
	) WITHOUT ROWID;

	CREATE TABLE sources (
		id INTEGER PRIMARY KEY,
		kind INTEGER NOT NULL,
		source_id TEXT NOT NULL,
		content_rev INTEGER NOT NULL,
		metadata_rev INTEGER NOT NULL,
		thread_id TEXT,
		message_id TEXT,
		date INTEGER NOT NULL,
		size INTEGER NOT NULL,
		flags INTEGER NOT NULL,
		known_flags INTEGER NOT NULL,
		UNIQUE (kind, source_id)
	);
	CREATE INDEX sources_date ON sources (date DESC, kind, source_id);
	CREATE INDEX sources_thread ON sources (thread_id) WHERE thread_id IS NOT NULL;
	CREATE INDEX sources_message_id ON sources (message_id) WHERE message_id IS NOT NULL;

	CREATE TABLE participants (
		source INTEGER NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
		role INTEGER NOT NULL,
		name TEXT NOT NULL,
		address TEXT NOT NULL,
		domain TEXT NOT NULL
	);
	CREATE INDEX participants_source ON participants (source);
	CREATE INDEX participants_address ON participants (address, role);
	CREATE INDEX participants_domain ON participants (domain, role);

	CREATE TABLE collections (
		source INTEGER NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
		collection_id TEXT NOT NULL,
		type INTEGER NOT NULL,
		PRIMARY KEY (source, collection_id)
	) WITHOUT ROWID;
	CREATE INDEX collections_member ON collections (collection_id, source);

	CREATE TABLE attachments (
		source INTEGER NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
		attachment_id TEXT NOT NULL,
		filename TEXT NOT NULL,
		mime TEXT NOT NULL,
		size INTEGER NOT NULL,
		PRIMARY KEY (source, attachment_id)
	) WITHOUT ROWID;

	CREATE TABLE coverage (
		source INTEGER NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
		dimension INTEGER NOT NULL,
		state INTEGER NOT NULL,
		PRIMARY KEY (source, dimension)
	) WITHOUT ROWID;
	CREATE INDEX coverage_state ON coverage (dimension, state);

	CREATE TABLE parts (
		id INTEGER PRIMARY KEY,
		source INTEGER NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
		field INTEGER NOT NULL,
		attachment_id TEXT,
		locator INTEGER,
		text TEXT NOT NULL
	);
	CREATE INDEX parts_source ON parts (source);

	CREATE TABLE literals (
		id INTEGER PRIMARY KEY,
		source INTEGER NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
		part INTEGER
	);
	CREATE INDEX literals_source ON literals (source);

	CREATE VIRTUAL TABLE parts_fts USING fts5 (
		body, source UNINDEXED, field UNINDEXED,
		${CONTENTLESS}, ${WORDS}
	);

	CREATE VIRTUAL TABLE literals_fts USING fts5 (
		body, source UNINDEXED, field UNINDEXED,
		${CONTENTLESS}, ${TRIGRAMS}
	);
	`,
	`
	ALTER TABLE attachments ADD COLUMN inline INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE sources ADD COLUMN list_id TEXT;
	CREATE INDEX sources_list ON sources (list_id) WHERE list_id IS NOT NULL;
	`,
	`
	CREATE TABLE checkpoints (
		job TEXT PRIMARY KEY,
		cursor TEXT NOT NULL
	) WITHOUT ROWID;
	`,
	`
	ALTER TABLE sources ADD COLUMN source_rev INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE sources ADD COLUMN extraction INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE sources ADD COLUMN extractor_epoch INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE sources ADD COLUMN size_version INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE sources ADD COLUMN warnings INTEGER NOT NULL DEFAULT 0;

	CREATE TABLE source_queue (
		kind INTEGER NOT NULL,
		source_id TEXT NOT NULL,
		source_rev INTEGER NOT NULL,
		content_rev INTEGER NOT NULL,
		metadata_rev INTEGER NOT NULL,
		state INTEGER NOT NULL,
		seen INTEGER NOT NULL DEFAULT 0,
		described_rev INTEGER NOT NULL DEFAULT 0,
		extracted_rev INTEGER NOT NULL DEFAULT 0,
		body_state INTEGER NOT NULL DEFAULT 0,
		reason TEXT,
		attempts INTEGER NOT NULL DEFAULT 0,
		next_at INTEGER NOT NULL DEFAULT 0,
		stored_at INTEGER NOT NULL DEFAULT 0,
		extractor_epoch INTEGER NOT NULL DEFAULT 0,
		pointers TEXT,
		PRIMARY KEY (kind, source_id)
	) WITHOUT ROWID;
	CREATE INDEX source_queue_describe ON source_queue (next_at, stored_at DESC) WHERE state != 2 AND described_rev < source_rev;
	CREATE INDEX source_queue_extract ON source_queue (next_at, stored_at DESC, kind, source_id) WHERE state = 0 AND kind <= 3 AND described_rev >= content_rev AND extracted_rev < content_rev;
	CREATE INDEX source_queue_state ON source_queue (kind, body_state);

	CREATE TABLE source_collections (
		collection_id TEXT PRIMARY KEY,
		kind TEXT NOT NULL,
		parent_id TEXT,
		position INTEGER NOT NULL,
		rev INTEGER NOT NULL,
		sealed_meta TEXT NOT NULL,
		meta_key_fingerprint TEXT NOT NULL,
		meta_schema_version INTEGER NOT NULL
	) WITHOUT ROWID;

	CREATE TABLE source_aliases (
		alias_id TEXT PRIMARY KEY,
		relation TEXT NOT NULL,
		key_epoch INTEGER NOT NULL,
		grants TEXT NOT NULL
	) WITHOUT ROWID;
	`,
	`
	CREATE TABLE history (
		id INTEGER PRIMARY KEY,
		at INTEGER NOT NULL,
		sealed BLOB NOT NULL
	);
	`,
	`
	ALTER TABLE parts ADD COLUMN place TEXT;
	CREATE INDEX literals_part ON literals (part) WHERE part IS NOT NULL;

	CREATE TABLE attachment_queue (
		kind INTEGER NOT NULL,
		source_id TEXT NOT NULL,
		attachment_id TEXT NOT NULL,
		content_rev INTEGER NOT NULL,
		filename TEXT NOT NULL,
		mime TEXT NOT NULL,
		state INTEGER NOT NULL DEFAULT 0,
		epoch INTEGER NOT NULL DEFAULT 0,
		reason TEXT,
		attempts INTEGER NOT NULL DEFAULT 0,
		next_at INTEGER NOT NULL DEFAULT 0,
		PRIMARY KEY (kind, source_id, attachment_id)
	) WITHOUT ROWID;
	CREATE INDEX attachment_queue_due ON attachment_queue (next_at, kind, source_id) WHERE state = 0;
	`,
	`
	ALTER TABLE source_queue ADD COLUMN artifact_rev INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE source_queue ADD COLUMN artifact_state INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE source_queue ADD COLUMN upload_at INTEGER NOT NULL DEFAULT 0;
	CREATE INDEX source_queue_upload ON source_queue (stored_at) WHERE artifact_state = 1;

	CREATE TABLE artifact_index (
		kind INTEGER NOT NULL,
		source_id TEXT NOT NULL,
		content_rev INTEGER NOT NULL,
		component_epoch INTEGER NOT NULL,
		extraction_rev INTEGER NOT NULL,
		seq INTEGER NOT NULL,
		state INTEGER NOT NULL DEFAULT 0,
		PRIMARY KEY (kind, source_id)
	) WITHOUT ROWID;
	CREATE INDEX artifact_index_listed ON artifact_index (kind, source_id, content_rev) WHERE state = 0;
	`,
	`
	CREATE TABLE passages (
		source INTEGER NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
		ordinal INTEGER NOT NULL,
		epoch INTEGER NOT NULL,
		field INTEGER NOT NULL,
		attachment_id TEXT,
		place TEXT,
		vector BLOB NOT NULL,
		PRIMARY KEY (source, ordinal)
	) WITHOUT ROWID;

	CREATE TABLE passage_refs (
		source INTEGER NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
		ordinal INTEGER NOT NULL,
		part INTEGER NOT NULL,
		start INTEGER NOT NULL,
		end INTEGER NOT NULL,
		PRIMARY KEY (source, ordinal, part, start)
	) WITHOUT ROWID;
	`,
	`
	CREATE TABLE passages_next (
		epoch INTEGER NOT NULL,
		source INTEGER NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
		ordinal INTEGER NOT NULL,
		field INTEGER NOT NULL,
		attachment_id TEXT,
		place TEXT,
		vector BLOB NOT NULL,
		PRIMARY KEY (epoch, source, ordinal)
	) WITHOUT ROWID;
	INSERT INTO passages_next (epoch, source, ordinal, field, attachment_id, place, vector)
		SELECT epoch, source, ordinal, field, attachment_id, place, vector FROM passages;

	CREATE TABLE passage_refs_next (
		epoch INTEGER NOT NULL,
		source INTEGER NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
		ordinal INTEGER NOT NULL,
		part INTEGER NOT NULL,
		start INTEGER NOT NULL,
		end INTEGER NOT NULL,
		PRIMARY KEY (epoch, source, ordinal, part, start)
	) WITHOUT ROWID;
	INSERT INTO passage_refs_next (epoch, source, ordinal, part, start, end)
		SELECT p.epoch, r.source, r.ordinal, r.part, r.start, r.end FROM passage_refs r JOIN passages p ON p.source = r.source AND p.ordinal = r.ordinal;

	DROP TABLE passage_refs;
	DROP TABLE passages;
	ALTER TABLE passages_next RENAME TO passages;
	ALTER TABLE passage_refs_next RENAME TO passage_refs;
	CREATE INDEX passages_source ON passages (source);
	CREATE INDEX passage_refs_source ON passage_refs (source);

	CREATE TABLE vector_uploads (
		source INTEGER PRIMARY KEY REFERENCES sources (id) ON DELETE CASCADE,
		epoch INTEGER NOT NULL,
		state INTEGER NOT NULL,
		rev INTEGER NOT NULL DEFAULT 0,
		upload_at INTEGER NOT NULL DEFAULT 0
	);
	CREATE INDEX vector_uploads_due ON vector_uploads (upload_at) WHERE state = 1;

	CREATE TABLE vector_index (
		source_id TEXT NOT NULL,
		content_rev INTEGER NOT NULL,
		component_epoch INTEGER NOT NULL,
		extraction_rev INTEGER NOT NULL,
		seq INTEGER NOT NULL,
		state INTEGER NOT NULL DEFAULT 0,
		PRIMARY KEY (source_id, component_epoch)
	) WITHOUT ROWID;
	CREATE INDEX vector_index_listed ON vector_index (source_id, content_rev) WHERE state = 0;
	`,
	`
	ALTER TABLE source_queue ADD COLUMN failures INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE attachment_queue ADD COLUMN failures INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE coverage ADD COLUMN failures INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE coverage ADD COLUMN reason TEXT;
	`,
	`
	CREATE TABLE held_claims (
		kind INTEGER NOT NULL,
		source_id TEXT NOT NULL,
		content_rev INTEGER NOT NULL,
		claim_id TEXT NOT NULL,
		expires_at INTEGER NOT NULL,
		PRIMARY KEY (kind, source_id)
	) WITHOUT ROWID;
	`,
	`
	ALTER TABLE attachment_queue ADD COLUMN ocr_state INTEGER;
	ALTER TABLE attachment_queue ADD COLUMN ocr_epoch INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE attachment_queue ADD COLUMN ocr_pack TEXT;
	ALTER TABLE attachment_queue ADD COLUMN ocr_confidence INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE attachment_queue ADD COLUMN ocr_low INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE attachment_queue ADD COLUMN ocr_from INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE attachment_queue ADD COLUMN ocr_to INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE attachment_queue ADD COLUMN ocr_langs TEXT;
	ALTER TABLE attachment_queue ADD COLUMN ocr_attempts INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE attachment_queue ADD COLUMN ocr_next_at INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE attachment_queue ADD COLUMN ocr_pages INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE attachment_queue ADD COLUMN ocr_slice INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE attachment_queue ADD COLUMN ocr_ms INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE attachment_queue ADD COLUMN ocr_local INTEGER NOT NULL DEFAULT 0;
	CREATE INDEX attachment_queue_ocr_due ON attachment_queue (ocr_next_at, kind, source_id) WHERE ocr_state = 0;
	`
];

export const SCHEMA_VERSION = MIGRATIONS.length;

const REQUIRED_TABLES = [
	'meta',
	'sources',
	'participants',
	'collections',
	'attachments',
	'coverage',
	'parts',
	'literals',
	'parts_fts',
	'literals_fts',
	'checkpoints',
	'source_queue',
	'source_collections',
	'source_aliases',
	'history',
	'attachment_queue',
	'artifact_index',
	'passages',
	'passage_refs',
	'vector_uploads',
	'vector_index',
	'held_claims'
];

export type SchemaState =
	| { kind: 'empty' }
	| { kind: 'current' }
	| { kind: 'behind'; version: number }
	| { kind: 'incompatible' };

function readMeta(db: Database, key: string): number | null {
	const value = db.selectValue('SELECT value FROM meta WHERE key = ?', [key]);
	return typeof value === 'number' ? value : null;
}

export function inspect(db: Database): SchemaState {
	const tables = new Set(db.selectValues("SELECT name FROM sqlite_schema WHERE type IN ('table', 'view')") as string[]);
	if (tables.size === 0) return { kind: 'empty' };
	if (!tables.has('meta')) return { kind: 'incompatible' };
	const version = readMeta(db, 'schema_version');
	const analyzer = readMeta(db, 'analyzer_version');
	if (version === null || version < 1 || version > SCHEMA_VERSION) return { kind: 'incompatible' };
	if (analyzer !== ANALYZER_VERSION) return { kind: 'incompatible' };
	if (version < SCHEMA_VERSION) return { kind: 'behind', version };
	if (REQUIRED_TABLES.some((t) => !tables.has(t))) return { kind: 'incompatible' };
	return { kind: 'current' };
}

export function migrate(db: Database, from: number): void {
	db.transaction('IMMEDIATE', () => {
		for (let v = from; v < SCHEMA_VERSION; v++) db.exec(MIGRATIONS[v]);
		db.exec('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?), (?, ?)', {
			bind: ['schema_version', SCHEMA_VERSION, 'analyzer_version', ANALYZER_VERSION]
		});
	});
}
