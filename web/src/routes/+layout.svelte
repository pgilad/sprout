<script lang="ts">
  import '@fontsource-variable/nunito';
  import '@fontsource-variable/fredoka';
  import '../lib/app.css';
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { LogOut, Plus } from '@lucide/svelte';
  import EditorDialog from '../lib/EditorDialog.svelte';
  import { createWorkspace } from '../lib/workspace.svelte';

  let { children } = $props();
  const workspace = createWorkspace();
  const activeChild = $derived(workspace.children.find((child) => child.id === Number(page.params.id)));
  const signInStatus = $derived(page.url.searchParams.get('signin'));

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
    <div class="topbar-actions">
      {#if workspace.children.length}
        <button class="button primary" type="button" aria-label="Add measurement" onclick={() => workspace.addMeasurement(activeChild?.id)}>
          <Plus size={20} strokeWidth={2.7} /> <span class="add-label">Add measurement</span><span class="add-short" aria-hidden="true">Add</span>
        </button>
      {/if}
      {#if workspace.journal && workspace.session?.authenticated}
        <button class="icon-button sign-out" type="button" aria-label="Sign out" title="Sign out" disabled={workspace.signingOut} onclick={() => workspace.signOut()}>
          <LogOut size={20} />
        </button>
      {/if}
    </div>
  </div>
</header>

<main id="main-content">
  {#if workspace.problem}
    <div class="panel message-panel" role="alert">
      <h1>Could not open the journal</h1>
      <p>{workspace.problem}</p>
      <button type="button" class="button secondary" onclick={() => workspace.load()}>Try again</button>
    </div>
  {:else if workspace.needsSignIn}
    <section class="panel sign-in" aria-labelledby="sign-in-heading">
      <img src="/icons/sprout-192.png" width="80" height="80" alt="" />
      <h1 id="sign-in-heading">Sign in to Sprout</h1>
      <p>Use your Pocket ID account to open your family journal.</p>
      {#if signInStatus === 'failed'}
        <p class="sign-in-problem" role="alert">Sign-in did not complete. Try again.</p>
      {:else if signInStatus === 'unavailable'}
        <p class="sign-in-problem" role="alert">Could not reach Pocket ID. Try again.</p>
      {/if}
      <form method="POST" action="/api/auth/login">
        <input type="hidden" name="next" value={page.url.pathname} />
        <button class="button primary" type="submit">Continue with Pocket ID</button>
      </form>
    </section>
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

<style>
  .topbar-actions { display: flex; align-items: center; gap: 10px; }
  .sign-out { border-color: var(--line); }
  .add-short { display: none; }
  .sign-in { display: grid; justify-items: start; gap: 13px; margin: clamp(18px, 5vw, 68px) auto; max-width: 450px; padding: clamp(20px, 5vw, 38px); }
  .sign-in img { border-radius: 20px; }
  .sign-in h1 { font-size: 36px; }
  .sign-in p { color: var(--muted); }
  .sign-in form { margin-top: 4px; }
  .sign-in .sign-in-problem { padding: 8px 10px; background: #fce5ef; border-radius: 8px; color: #833554; }
  @media (max-width: 365px) {
    .topbar-actions { gap: 5px; }
    .sign-out { width: 31px; }
    .topbar-actions:has(.sign-out) .add-label { display: none; }
    .topbar-actions:has(.sign-out) .add-short { display: inline; }
  }
</style>
