<script lang="ts">
  import '@fontsource-variable/nunito';
  import '@fontsource-variable/fredoka';
  import '../lib/app.css';
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { Plus } from '@lucide/svelte';
  import EditorDialog from '../lib/EditorDialog.svelte';
  import { createWorkspace } from '../lib/workspace.svelte';

  let { children } = $props();
  const workspace = createWorkspace();
  const activeChild = $derived(workspace.children.find((child) => child.id === Number(page.params.id)));

  onMount(() => { void workspace.load(); });

  $effect(() => {
    if (!workspace.notice) return;
    const timer = setTimeout(() => { workspace.notice = ''; }, 4200);
    return () => clearTimeout(timer);
  });
</script>

<a class="skip-link" href="#main-content">Skip to content</a>
<header class="topbar">
  <div class="topbar-inner">
    <a class="brand" href="/" aria-label="Sprout overview">
      <img class="brand-mark" src="/icons/sprout-192.png" width="44" height="44" alt="" />
      <span>sprout<span class="brand-period">.</span></span>
    </a>
    {#if workspace.children.length}
      <button class="button primary" type="button" onclick={() => workspace.addMeasurement(activeChild?.id)}>
        <Plus size={20} strokeWidth={2.7} /> <span>Add measurement</span>
      </button>
    {/if}
  </div>
</header>

<main id="main-content">
  {#if workspace.problem}
    <div class="panel message-panel" role="alert">
      <h1>Could not open the journal</h1>
      <p>{workspace.problem}</p>
      <button type="button" class="button secondary" onclick={() => workspace.load()}>Try again</button>
    </div>
  {:else if !workspace.journal}
    <div class="message-panel" role="status">Loading the journal…</div>
  {:else}
    {@render children()}
  {/if}
</main>

{#if workspace.editor}
  {#key workspace.editor}<EditorDialog editor={workspace.editor} />{/key}
{/if}
<div class="notice-region" aria-live="polite">
  {#if workspace.notice}
    <div class="notice" role="status">{workspace.notice}</div>
  {/if}
</div>
