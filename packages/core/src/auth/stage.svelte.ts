import { createContext } from 'svelte';
import type { GateStage } from './scene/gate';

export class AuthStage {
	gate = $state<GateStage>('closed');
	headerSwitch = $state(false);
	signingIn = $state(false);
}

const [read, write, provided] = createContext<AuthStage>();

export function provideStage(): AuthStage {
	return write(new AuthStage());
}

export function currentStage(): AuthStage | null {
	return provided() ? read() : null;
}
