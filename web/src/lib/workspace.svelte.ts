import { getContext, setContext } from 'svelte';
import type { Child, Journal, Measurement } from './journal';

export type Editor =
  | { type: 'child'; child?: Child }
  | { type: 'measurement'; childId?: number; measurement?: Measurement }
  | { type: 'deleteChild'; child: Child }
  | { type: 'deleteMeasurement'; child: Child; measurement: Measurement };

export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: data === undefined ? undefined : { 'content-type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data)
    });
  } catch {
    throw new Error('Could not reach the journal. Check that the server is running.');
  }
  if (!response.ok) {
    let message = 'Could not complete the request. Try again.';
    if (response.headers.get('content-type')?.includes('application/json')) {
      const body = await response.json();
      if (typeof body.error === 'string') message = body.error;
    } else if (response.status === 413) {
      message = 'Choose a smaller photo.';
    } else if (response.status === 422 || response.status === 400) {
      message = 'Check the dates and measurement values.';
    }
    throw new Error(message);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Could not complete the request. Try again.';
}

class Workspace {
  journal = $state<Journal | null>(null);
  problem = $state('');
  editor = $state<Editor | null>(null);
  selected = $state<number[]>([]);
  notice = $state('');
  children = $derived(this.journal?.children ?? []);
  measurements = $derived(this.journal?.measurements ?? []);

  async load() {
    this.problem = '';
    try {
      this.journal = await api<Journal>('/journal');
    } catch (error) {
      this.problem = errorMessage(error);
    }
  }

  addMeasurement(childId?: number) {
    this.editor = { type: 'measurement', childId };
  }

  saveChild(child: Child) {
    if (!this.journal) return;
    const children = this.journal.children;
    this.journal.children = children.some((entry) => entry.id === child.id)
      ? children.map((entry) => entry.id === child.id ? child : entry)
      : [...children, child];
  }

  saveMeasurement(measurement: Measurement) {
    if (!this.journal) return;
    this.journal.measurements = [
      measurement,
      ...this.journal.measurements.filter((entry) => entry.id !== measurement.id)
    ].sort((a, b) => b.measuredOn.localeCompare(a.measuredOn) || b.id - a.id);
  }

  removeChild(id: number) {
    if (!this.journal) return;
    this.journal.children = this.journal.children.filter((child) => child.id !== id);
    this.journal.measurements = this.journal.measurements.filter((entry) => entry.childId !== id);
    const remaining = this.selected.filter((selected) => selected !== id);
    this.selected = remaining.length === this.journal.children.length ? [] : remaining;
  }

  removeMeasurement(id: number) {
    if (!this.journal) return;
    this.journal.measurements = this.journal.measurements.filter((entry) => entry.id !== id);
  }
}

const key = Symbol('workspace');

export function createWorkspace() {
  return setContext(key, new Workspace());
}

export function getWorkspace() {
  return getContext<Workspace>(key);
}
