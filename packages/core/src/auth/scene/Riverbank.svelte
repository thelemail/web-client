<script lang="ts">
	import './riverbank.css';
	import GateDoors from './GateDoors.svelte';
	import SceneCredit from './SceneCredit.svelte';
	import type { GateStage } from './gate';

	let { stage }: { stage: GateStage } = $props();
</script>

<div class="riverbank">
	<span class="hills hills-left" aria-hidden="true"></span>
	<div class="gate">
		<div class="gate-art" aria-hidden="true">
			<span class="gate-back"></span>
			<GateDoors {stage} />
			<span class="gate-front"></span>
		</div>
		<SceneCredit />
	</div>
	<span class="hills hills-right" aria-hidden="true"></span>
</div>
