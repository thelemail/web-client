export type DpopCommand = 'proof' | 'adopt' | 'forget';

export interface DpopRequest {
	id: string;
	cmd: DpopCommand;
	args?: unknown;
}

export interface DpopReply {
	id: string;
	value?: unknown;
	error?: string;
}

export interface DpopProofArgs {
	slot: string;
	htm: string;
	htu: string;
	ath?: string;
	nonce?: string;
	serverClockOffsetMs?: number;
}

export interface DpopProofResponse {
	proof: string;
}

export interface DpopAdoptArgs {
	from: string;
	to: string;
}

export interface DpopForgetArgs {
	slot: string;
}
