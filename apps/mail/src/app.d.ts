interface ImportMetaEnv {
	readonly PUBLIC_API_BASE_URL?: string;
	readonly PUBLIC_THELEMAIL_PRODUCT?: string;
	readonly PUBLIC_PRODUCT_ORIGINS?: string;
	readonly PUBLIC_DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED?: string;
	readonly PUBLIC_POLICY_ANCHOR?: string;
	readonly PUBLIC_TLOG_POLICY?: string;
	readonly PUBLIC_PARSER_ORIGIN?: string;
	readonly PUBLIC_LAUNCHED_PRODUCTS?: string;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}

declare global {
	namespace App {
		interface PageState {
			composeExpanded?: boolean;
			replyExpanded?: boolean;
		}
	}
}

export {};
