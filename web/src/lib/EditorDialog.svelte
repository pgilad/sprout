<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { Camera, Pencil, Plus, Trash2, X } from '@lucide/svelte';
  import Avatar from './Avatar.svelte';
  import { usesLength } from './growth-percentiles';
  import { dateLabel, genders, today } from './journal';
  import type { Child, Gender, Measurement } from './journal';
  import { ApiRequestError, api, errorMessage, getWorkspace } from './workspace.svelte';
  import type { Editor } from './workspace.svelte';

  let { editor }: { editor: Editor } = $props();
  const workspace = getWorkspace();
  const dialogId = $props.id();
  const profile = $derived(editor.type === 'child' ? editor.child : undefined);
  const entry = $derived(editor.type === 'measurement' ? editor.measurement : undefined);
  const title = $derived(
    editor.type === 'child' ? (profile ? 'Edit profile' : 'Add child') :
    editor.type === 'measurement' ? (entry ? 'Edit measurement' : 'Add measurement') :
    editor.type === 'deleteChild' ? 'Delete profile?' : 'Delete measurement?'
  );
  let dialog: HTMLDialogElement;
  let name = $state('');
  let gender = $state<Gender | ''>('');
  let birthDate = $state('');
  let photo = $state('');
  let removePhoto = $state(false);
  let loadingPhoto = $state(false);
  let childId = $state<number | undefined>(undefined);
  let measuredOn = $state(today());
  let heightCm = $state<number | undefined>();
  let weightKg = $state<number | undefined>();
  let busy = $state(false);
  let problem = $state('');
  const measurementChild = $derived(workspace.children.find((child) => child.id === childId));
  const measureLength = $derived(measurementChild && usesLength(measurementChild.birthDate, measuredOn));
  const existingEntry = $derived(editor.type === 'measurement' && !entry
    ? workspace.measurements.find((measurement) => measurement.childId === childId && measurement.measuredOn === measuredOn)
    : undefined);

  onMount(() => {
    name = profile?.name ?? '';
    gender = profile?.gender ?? '';
    birthDate = profile?.birthDate ?? '';
    if (editor.type === 'measurement') {
      childId = entry?.childId ?? editor.childId ?? (workspace.children.length === 1 ? workspace.children[0].id : undefined);
      measuredOn = entry?.measuredOn ?? today();
      heightCm = entry?.heightCm ?? undefined;
      weightKg = entry?.weightKg ?? undefined;
    }
    dialog.showModal();
    return () => dialog.close();
  });

  function close() {
    if (!busy) workspace.editor = null;
  }

  async function pickPhoto(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    loadingPhoto = true;
    problem = '';
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const ratio = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        const context = canvas.getContext('2d');
        if (!context) throw new Error();
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const image = canvas.toDataURL('image/webp', 0.84);
        if (!image.startsWith('data:image/webp;')) throw new Error();
        photo = image;
        removePhoto = false;
      } finally {
        bitmap.close();
      }
    } catch {
      problem = 'Could not read that photo. Choose a JPEG, PNG, or WebP image.';
    } finally {
      loadingPhoto = false;
    }
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (busy || loadingPhoto || existingEntry) return;
    problem = '';
    busy = true;
    try {
      if (editor.type === 'child') {
        const editing = Boolean(profile);
        const child = await api<Child>(profile ? `/children/${profile.id}` : '/children', editing ? 'PUT' : 'POST', {
          name: name.trim(), gender, birthDate, photo: photo || null, removePhoto
        });
        workspace.saveChild(child);
        workspace.notice = editing ? 'Profile updated.' : 'Profile added.';
        workspace.editor = null;
        if (!editing) await goto(`/children/${child.id}`);
      } else if (editor.type === 'measurement') {
        if (!measurementChild) throw new Error('Select a child.');
        if (heightCm === undefined && weightKg === undefined) throw new Error('Enter a height, a weight, or both.');
        const path = entry ? `/measurements/${entry.id}` : `/children/${measurementChild.id}/measurements`;
        const measurement = await api<Measurement>(path, entry ? 'PUT' : 'POST', {
          measuredOn, heightCm: heightCm ?? null, weightKg: weightKg ?? null
        });
        workspace.saveMeasurement(measurement);
        workspace.notice = entry ? 'Measurement updated.' : 'Measurement added.';
        workspace.editor = null;
      } else if (editor.type === 'deleteChild') {
        await api(`/children/${editor.child.id}`, 'DELETE');
        await goto('/');
        workspace.removeChild(editor.child.id);
        workspace.notice = 'Profile deleted.';
        workspace.editor = null;
      } else {
        await api(`/measurements/${editor.measurement.id}`, 'DELETE');
        workspace.removeMeasurement(editor.measurement.id);
        workspace.notice = 'Measurement deleted.';
        workspace.editor = null;
      }
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) workspace.requireSignIn();
      else problem = errorMessage(error);
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby={dialogId} oncancel={(event) => { event.preventDefault(); close(); }}>
  <form onsubmit={save}>
    <div class="dialog-header">
      <div class="dialog-heading">
        <div class="dialog-icon">
          {#if editor.type === 'deleteChild' || editor.type === 'deleteMeasurement'}<Trash2 size={20} />{:else if profile || entry}<Pencil size={20} />{:else}<Plus size={22} />{/if}
        </div>
        <h2 id={dialogId}>{title}</h2>
      </div>
      <button type="button" aria-label="Close" title="Close" class="icon-button" onclick={close} disabled={busy}><X size={21} /></button>
    </div>
    <fieldset disabled={busy}>
      {#if editor.type === 'child'}
        <div class="photo-field">
          <span class="photo-preview" aria-hidden="true">
            {#if photo}<img src={photo} alt="" />{:else if profile && !removePhoto}<Avatar child={profile} size={56} />{:else}<Camera size={21} />{/if}
          </span>
          <div>
            <label class="upload button secondary">
              <input type="file" accept="image/jpeg,image/png,image/webp" onchange={pickPhoto} disabled={loadingPhoto} />
              {loadingPhoto ? 'Reading photo…' : 'Choose photo'}
            </label>
            {#if photo || (profile?.hasPhoto && !removePhoto)}
              <button type="button" class="text-button" onclick={() => { photo = ''; removePhoto = true; }} disabled={loadingPhoto}>Remove photo</button>
            {/if}
          </div>
        </div>
        <label>Name <input type="text" name="name" bind:value={name} maxlength="80" autocomplete="off" required /></label>
        <div class="field-row">
          <label>Gender
            <select name="gender" bind:value={gender} required>
              <option value="" disabled>Select gender</option>
              {#each Object.entries(genders) as [value, label] (value)}<option {value}>{label}</option>{/each}
            </select>
          </label>
          <label>Date of birth <input type="date" name="birthDate" bind:value={birthDate} min="0001-01-01" max={today()} required /></label>
        </div>
      {:else if editor.type === 'measurement'}
        <label>Child
          <select name="child" bind:value={childId} required disabled={Boolean(entry)}>
            <option value={undefined} disabled>Select child</option>
            {#each workspace.children as child (child.id)}<option value={child.id}>{child.name}</option>{/each}
          </select>
        </label>
        <label>Date <input type="date" name="measuredOn" bind:value={measuredOn} min={measurementChild?.birthDate ?? '0001-01-01'} max={today()} required /></label>
        {#if existingEntry}
          <div class="existing-entry">
            <p>This child already has an entry on this date.</p>
            <button class="text-button" type="button" onclick={() => workspace.editor = { type: 'measurement', measurement: existingEntry }}>Edit this entry</button>
          </div>
        {/if}
        <div class="field-row">
          <label>{measureLength ? 'Length (cm, lying down)' : 'Height (cm)'} <input type="number" name="heightCm" bind:value={heightCm} min="0" step="any" inputmode="decimal" /></label>
          <label>Weight (kg) <input type="number" name="weightKg" bind:value={weightKg} min="0" step="any" inputmode="decimal" /></label>
        </div>
        <p class="help">{measureLength ? 'Enter a length, a weight, or both.' : 'Enter a height, a weight, or both.'}</p>
      {:else if editor.type === 'deleteChild'}
        <p class="help">Delete {editor.child.name}’s profile and all their measurements? This action is permanent.</p>
      {:else}
        <p class="help">Delete {editor.child.name}’s measurement from {dateLabel(editor.measurement.measuredOn)}? This action is permanent.</p>
      {/if}
    </fieldset>

    {#if problem}<p class="form-error" role="alert">{problem}</p>{/if}

    <div class="dialog-footer">
      {#if editor.type === 'child' && profile}
        <button type="button" class="text-button delete-profile" disabled={busy} onclick={() => workspace.editor = { type: 'deleteChild', child: profile }}><Trash2 size={15} /> Delete profile</button>
      {/if}
      <button type="button" class="button secondary" disabled={busy} onclick={close}>Cancel</button>
      {#if editor.type === 'deleteChild' || editor.type === 'deleteMeasurement'}
        <button type="submit" class="button danger" disabled={busy}>{busy ? 'Deleting…' : 'Delete'}</button>
      {:else}
        <button type="submit" class="button primary" disabled={busy || loadingPhoto || Boolean(existingEntry)}>{busy ? 'Saving…' : 'Save'}</button>
      {/if}
    </div>
  </form>
</dialog>

<style>
  dialog { width: min(470px, calc(100% - 24px)); max-height: calc(100dvh - 32px); overflow: auto; border: 1px solid var(--line); border-radius: 20px; background: var(--paper); color: var(--ink); padding: 22px; box-shadow: 0 18px 60px #32205450; }
  dialog::backdrop { background: #2f214c70; }
  .dialog-header, .dialog-heading { display: flex; align-items: center; gap: 11px; }
  .dialog-header { justify-content: space-between; margin-bottom: 19px; }
  .dialog-icon { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 9px; background: var(--lavender); color: var(--purple-deep); }
  h2 { font-size: 27px; letter-spacing: -.55px; }
  fieldset { display: grid; gap: 13px; min-width: 0; margin: 0; padding: 0; border: 0; }
  label:not(.upload) { display: grid; align-content: start; gap: 5px; min-width: 0; font-size: 12px; font-weight: 810; }
  input:not([type='file']), select { display: block; margin: 0; width: 100%; min-width: 0; min-height: 41px; padding: 8px 10px; border: 1px solid #d9caed; border-radius: 8px; color: var(--ink); background: #fffefa; font-size: 13px; font-weight: 650; }
  .field-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 11px; }
  .help { font-size: 13px; color: var(--muted); }
  .photo-field { display: flex; align-items: center; gap: 12px; }
  .photo-preview { display: grid; place-items: center; width: 56px; height: 56px; flex: 0 0 56px; overflow: hidden; border-radius: 50%; background: var(--lavender); color: var(--purple-deep); }
  .photo-preview img { height: 100%; width: 100%; object-fit: cover; }
  .upload { position: relative; cursor: pointer; min-height: 35px; }
  .upload:focus-within { outline: 2px solid #754ee2; outline-offset: 3px; }
  .upload input { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); }
  .text-button { background: none; padding: 6px; border: 0; border-radius: 5px; font-size: 11px; font-weight: 790; color: var(--muted); }
  .text-button:hover { text-decoration: underline; }
  .existing-entry { display: flex; justify-content: space-between; align-items: center; gap: 5px 10px; flex-wrap: wrap; border-radius: 8px; padding: 7px 10px; background: var(--lavender); font-size: 13px; }
  .existing-entry .text-button { color: var(--purple-deep); font-size: inherit; text-decoration: underline; }
  .delete-profile { display: flex; align-items: center; gap: 5px; color: #8c365c; margin-right: auto; }
  .form-error { margin-top: 13px; border-radius: 7px; padding: 8px 10px; background: #fce5ef; color: #833554; font-size: 12px; }
  .dialog-footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 21px; }
  @media (max-width: 400px) {
    dialog { padding: 16px; }
    .field-row { grid-template-columns: 1fr; }
  }
</style>
