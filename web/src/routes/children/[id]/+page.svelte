<script lang="ts">
  import { page } from '$app/state';
  import GrowthView from '../../../lib/GrowthView.svelte';
  import { getWorkspace } from '../../../lib/workspace.svelte';

  const workspace = getWorkspace();
  const id = $derived(Number(page.params.id));
  const child = $derived(workspace.children.find((entry) => entry.id === id));
</script>

<svelte:head><title>{child ? `${child.name} · Sprout` : 'Child profile · Sprout'}</title></svelte:head>
{#if child}
  {#key child.id}<GrowthView profile={child} />{/key}
{:else}
  <div class="panel message-panel">
    <h1>Child not found</h1>
    <a class="button secondary" href="/">Back to overview</a>
  </div>
{/if}
