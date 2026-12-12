<script lang="ts">
  import type { Child } from './journal';
  import { childColor, initials, photoUrl } from './journal';

  let { child, size = 37 }: { child: Child; size?: number } = $props();
  const color = $derived(childColor(child.id));
  const url = $derived(photoUrl(child));
  let failed = $state('');
</script>

<span class="avatar" aria-hidden="true" style:--size={`${size}px`} style:--avatar-bg={color.fill} style:--avatar-color={color.text}>
  {#if url && url !== failed}
    <img src={url} alt="" onerror={() => failed = url} />
  {:else}
    {initials(child.name)}
  {/if}
</span>

<style>
  .avatar {
    display: inline-grid;
    place-items: center;
    flex: 0 0 var(--size);
    width: var(--size);
    height: var(--size);
    overflow: hidden;
    border-radius: 50%;
    border: 1px solid color-mix(in srgb, var(--avatar-bg), var(--avatar-color) 24%);
    background: var(--avatar-bg);
    color: var(--avatar-color);
    font-size: calc(var(--size) * .36);
    font-family: var(--heading);
    font-weight: 650;
    line-height: 1;
  }

  img { display: block; width: 100%; height: 100%; object-fit: cover; }
</style>
