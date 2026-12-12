<script lang="ts">
  import { ArrowDownRight, ArrowLeft, ArrowUpRight, CalendarDays, Check, ChevronLeft, ChevronRight, Pencil, Plus, Ruler, Scale, Trash2, UsersRound } from '@lucide/svelte';
  import Avatar from './Avatar.svelte';
  import GrowthChart from './GrowthChart.svelte';
  import { growthPercentile, percentileLabel } from './growth-percentiles';
  import { ageLabel, childColor, dateLabel, genders, measurementValue, metrics } from './journal';
  import type { Child, Metric } from './journal';
  import { getWorkspace } from './workspace.svelte';

  let { profile }: { profile?: Child } = $props();
  const workspace = getWorkspace();
  const hasChildren = $derived(workspace.children.length > 0);
  const canCompare = $derived(workspace.children.length > 1);
  const activeChildren = $derived(profile ? [profile] : workspace.selected.length
    ? workspace.children.filter((child) => workspace.selected.includes(child.id))
    : workspace.children);
  const activeMeasurements = $derived.by(() => {
    const ids = new Set(activeChildren.map((child) => child.id));
    return workspace.measurements.filter((measurement) => ids.has(measurement.childId));
  });

  const childLookup = $derived(new Map(activeChildren.map((child) => [child.id, child])));
  const measurementMetrics = Object.keys(metrics) as Metric[];
  const latest = $derived(activeChildren.map((child) => {
    const entries = activeMeasurements.filter((entry) => entry.childId === child.id);
    return {
      child,
      date: entries[0]?.measuredOn,
      readings: measurementMetrics.map((metric) => {
        const [first, previous] = entries.filter((entry) => entry[metric] !== null);
        const value = first?.[metric] ?? null;
        const prior = previous?.[metric] ?? null;
        const percentile = first ? growthPercentile(child, first, metric) : null;
        return { metric, value, percentile, change: value !== null && prior !== null ? value - prior : null, date: first?.measuredOn };
      })
    };
  }));

  const pageSize = 5;
  let historyPage = $state(0);
  const pageCount = $derived(Math.ceil(activeMeasurements.length / pageSize));
  const visiblePage = $derived(Math.min(historyPage, Math.max(0, pageCount - 1)));
  const history = $derived(activeMeasurements.slice(visiblePage * pageSize, (visiblePage + 1) * pageSize));

  function toggleChild(id: number) {
    const selected = workspace.selected;
    const next = selected.includes(id)
      ? selected.filter((entry) => entry !== id)
      : [...selected, id];
    workspace.selected = next.length === workspace.children.length ? [] : next;
    historyPage = 0;
  }
</script>

{#if profile}
  <div class="profile-nav">
    <a class="back-link" href="/"><ArrowLeft size={17} /> Back to journal</a>
  </div>
  {@const color = childColor(profile.id)}
  <section class="hero profile-hero" aria-labelledby="page-heading" style:--profile-color={color.fill}>
    <div class="hero-copy">
      <span class="portrait"><Avatar child={profile} size={76} /></span>
      <div>
        <h1 id="page-heading">{profile.name}</h1>
        <p>{ageLabel(profile.birthDate)} old <span aria-hidden="true">·</span> {genders[profile.gender]}</p>
        <div class="birth"><CalendarDays size={15} /> Born {dateLabel(profile.birthDate)}</div>
      </div>
    </div>
    <button class="button profile-edit" type="button" onclick={() => workspace.editor = { type: 'child', child: profile }}><Pencil size={15} /> Edit profile</button>
  </section>
{:else}
  <section class="hero story-hero" aria-labelledby="page-heading">
    <div class="hero-copy">
      {#if hasChildren}
        <h1 id="page-heading">Look how we’re <span>growing!</span></h1>
        <p>Follow your children’s height and weight as they grow.</p>
      {:else}
        <h1 id="page-heading">Start your growth journal</h1>
        <p>Add a child to record their height, weight, or both.</p>
        <button class="button primary first-child" type="button" onclick={() => workspace.editor = { type: 'child' }}><Plus size={20} strokeWidth={2.7} /> Add first child</button>
      {/if}
    </div>
    <div class="hero-art" aria-hidden="true"><img src="/growth-friends.webp" alt="" fetchpriority="high" /></div>
  </section>

  {#if hasChildren}
    <section class="roster" aria-labelledby="roster-heading">
      <h2 id="roster-heading">{canCompare ? 'Compare children' : 'Children'}</h2>
      <div class="filter-buttons" role="group" aria-label="Children in the chart">
        {#if canCompare}
          <button class="family-filter" class:pressed={!workspace.selected.length} aria-pressed={!workspace.selected.length} type="button" onclick={() => { workspace.selected = []; historyPage = 0; }}>
            <span class="family-icon"><UsersRound size={20} /> </span><span>All children</span>
            {#if !workspace.selected.length}<Check size={16} strokeWidth={2.8} />{/if}
          </button>
        {/if}
        {#each workspace.children as child (child.id)}
          {@const color = childColor(child.id)}
          {@const selected = workspace.selected.includes(child.id)}
          <div class="kid-card" class:selected style:--kid-fill={color.fill} style:--kid-line={color.line}>
            {#if canCompare}
              <button class="kid-filter" aria-pressed={selected} type="button" onclick={() => toggleChild(child.id)}>
                <Avatar {child} size={36} /> <span>{child.name}</span>
                {#if selected}<Check size={15} strokeWidth={2.8} />{/if}
              </button>
              <a class="kid-profile icon-button" href={`/children/${child.id}`} aria-label={`Open ${child.name}’s profile`} title={`Open ${child.name}’s profile`}><ChevronRight size={18} /></a>
            {:else}
              <a class="kid-filter" href={`/children/${child.id}`}><Avatar {child} size={36} /> <span>{child.name}</span><ChevronRight size={18} /></a>
            {/if}
          </div>
        {/each}
        <button class="add-child" type="button" onclick={() => workspace.editor = { type: 'child' }}><Plus size={19} strokeWidth={2.5} /> Add child</button>
      </div>
    </section>
  {/if}
{/if}

{#if hasChildren}
  <div class="growth-grid" class:profile-grid={profile}>
    <GrowthChart children={activeChildren} measurements={activeMeasurements} />
    <section class="latest" aria-labelledby="latest-heading">
      <h2 id="latest-heading">Latest measurements</h2>
      <div class="latest-cards">
        {#each latest as { child, date, readings } (child.id)}
          {@const color = childColor(child.id)}
          <article class="reading-card" style:--kid-fill={color.fill} style:--kid-line={color.line}>
            <div class="reading-header">
              <Avatar {child} size={35} />
              <div>
                <a href={`/children/${child.id}`}>{child.name}</a>
                <p>{date ? dateLabel(date) : 'No measurements yet'}</p>
              </div>
              {#if !profile}
                <a class="icon-button" href={`/children/${child.id}`} aria-label={`Open ${child.name}’s profile`}><ChevronRight size={18} /></a>
              {/if}
            </div>
            {#if date}
              <dl class="readings">
                {#each readings as { metric, value, percentile, change, date: readingDate } (metric)}
                  <div>
                    <dt>
                      {#if metric === 'heightCm'}<Ruler size={14} />{:else}<Scale size={14} />{/if}
                      {metrics[metric].label}
                    </dt>
                    <dd>
                      {#if value !== null}
                        <div class="reading-value">{measurementValue(value)} <span>{metrics[metric].unit}</span></div>
                        {#if percentile !== null}<small>({percentileLabel(percentile)})</small>{/if}
                        {#if readingDate && readingDate !== date}
                          <small>{dateLabel(readingDate)}</small>
                        {/if}
                        {#if change !== null && Math.abs(change) > 1e-9}
                          <div class="change" class:negative={change < 0} title="Change from the previous reading">
                            {#if change < 0}<ArrowDownRight size={13} />{:else}<ArrowUpRight size={13} />{/if}
                            {change < 0 ? '−' : '+'}{measurementValue(Math.abs(change))} {metrics[metric].unit}
                          </div>
                        {/if}
                      {:else}
                        <small>Not recorded</small>
                      {/if}
                    </dd>
                  </div>
                {/each}
              </dl>
            {:else}
              <button class="button secondary missing-reading" type="button" onclick={() => workspace.addMeasurement(child.id)}><Plus size={15} /> Add measurement</button>
            {/if}
          </article>
        {/each}
      </div>
    </section>
  </div>

  <section class="panel history" aria-labelledby="history-heading">
    <div class="history-heading">
      <h2 id="history-heading">Measurement history</h2>
    </div>
    {#if history.length}
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              {#if !profile}<th scope="col">Child</th>{/if}
              <th scope="col">Date</th>
              <th scope="col">Age</th>
              <th scope="col">Height</th>
              <th scope="col">Weight</th>
              <th scope="col" class="actions">Actions</th>
            </tr>
          </thead>
          <tbody>
            {#each history as measurement (measurement.id)}
              {@const child = childLookup.get(measurement.childId)}
              {#if child}
                <tr>
                  {#if !profile}<th scope="row"><a class="table-child" href={`/children/${child.id}`}><Avatar {child} size={25} /> {child.name}</a></th>{/if}
                  <td>{dateLabel(measurement.measuredOn)}</td>
                  <td>{ageLabel(child.birthDate, measurement.measuredOn)}</td>
                  {#each measurementMetrics as metric (metric)}
                    {@const value = measurement[metric]}
                    {@const percentile = growthPercentile(child, measurement, metric)}
                    <td>
                      {value === null ? '—' : `${measurementValue(value)} ${metrics[metric].unit}`}
                      {#if percentile !== null}<span class="history-percentile">({percentileLabel(percentile)})</span>{/if}
                    </td>
                  {/each}
                  <td class="actions">
                    <button class="icon-button" title="Edit entry" aria-label={`Edit ${child.name}’s measurement on ${dateLabel(measurement.measuredOn)}`} type="button" onclick={() => workspace.editor = { type: 'measurement', measurement }}><Pencil size={16} /></button>
                    <button class="icon-button delete" title="Delete entry" aria-label={`Delete ${child.name}’s measurement on ${dateLabel(measurement.measuredOn)}`} type="button" onclick={() => workspace.editor = { type: 'deleteMeasurement', child, measurement }}><Trash2 size={16} /></button>
                  </td>
                </tr>
              {/if}
            {/each}
          </tbody>
        </table>
      </div>
      {#if pageCount > 1}
        <div class="history-footer">
          <span>Showing {visiblePage * pageSize + 1}–{visiblePage * pageSize + history.length} of {activeMeasurements.length}</span>
          <button class="icon-button" title="Previous page" aria-label="Previous page" type="button" disabled={visiblePage === 0} onclick={() => historyPage = visiblePage - 1}><ChevronLeft size={18} /></button>
          <button class="icon-button" title="Next page" aria-label="Next page" type="button" disabled={visiblePage >= pageCount - 1} onclick={() => historyPage = visiblePage + 1}><ChevronRight size={18} /></button>
        </div>
      {/if}
    {:else}
      <p class="history-empty">No measurements yet. Add a measurement to start the chart.</p>
    {/if}
  </section>
{/if}

<style>
  .hero { position: relative; isolation: isolate; display: flex; align-items: center; justify-content: space-between; gap: 18px; overflow: hidden; padding: 32px 44px; border-radius: 25px; }
  .story-hero {
    min-height: 264px;
    background-color: #e9ddff;
    background-image: radial-gradient(circle, #bfabe580 1px, transparent 1.5px);
    background-size: 18px 18px;
    border: 1.5px solid #cbb6f5;
    box-shadow: 0 4px 0 #e1d1fb;
  }
  .story-hero .hero-copy { position: relative; z-index: 1; }
  h1 { max-width: 14ch; font-size: clamp(42px, 6.2vw, 79px); letter-spacing: -.033em; line-height: .96; overflow-wrap: anywhere; }
  .story-hero h1 span { display: block; width: fit-content; color: #5033a6; position: relative; }
  .story-hero h1 span::before { position: absolute; z-index: -1; content: ''; inset: auto -8px 2px -5px; height: .23em; background: #ffcd65; border-radius: 70% 55% 58% 45%; transform: rotate(-3deg); }
  .hero p { max-width: 34ch; margin-top: 14px; color: #4f3d70; font-size: clamp(14px, 1.6vw, 16px); font-weight: 740; }
  .first-child { margin-top: 15px; }
  .hero-art { position: absolute; inset: 0 2.5% 0 auto; width: 56%; pointer-events: none; }
  .hero-art::before { position: absolute; z-index: -1; content: ''; inset: 10% 4% -32% 14%; border-radius: 56% 46% 0 0; background: #dfcbfc; transform: rotate(-5deg); }
  .hero-art img { display: block; position: absolute; inset: 3% auto auto 4%; width: 96%; height: 98%; object-fit: contain; object-position: center; }
  .profile-nav { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 13px; }
  .back-link { display: inline-flex; align-items: center; gap: 7px; color: var(--purple-deep); font-size: 14px; font-weight: 850; }
  .back-link:hover { text-decoration: underline; }
  .profile-hero { min-height: 175px; background: var(--profile-color); border: 1.5px solid color-mix(in srgb, var(--profile-color), #655694 30%); }
  .profile-hero .hero-copy { display: flex; align-items: center; gap: 17px; min-width: 0; }
  .portrait { display: flex; padding: 4px; border-radius: 50%; background: #fff9ec; border: 1px solid #a496be; box-shadow: 0 3px 0 #a496be60; }
  .profile-hero h1 { font-size: clamp(35px, 5vw, 56px); }
  .profile-hero p { margin-top: 7px; }
  .profile-hero p span { margin-inline: 4px; }
  .profile-edit { background: #fffefa; border-color: #c3b3e5; color: var(--purple-deep); box-shadow: 0 2px 0 #c3b3e5; }
  .profile-edit:hover { background: var(--lavender); }
  .birth { display: flex; align-items: center; gap: 6px; margin-top: 9px; color: #4b3f61; font-size: 14px; }
  .roster { display: grid; gap: 10px; margin: 26px 0 24px; }
  .roster h2 { font-size: 23px; }
  .filter-buttons { display: flex; align-items: stretch; flex-wrap: wrap; gap: 10px; }
  .family-filter, .kid-card, .add-child { min-height: 52px; border-radius: 13px; font-size: 14px; font-weight: 850; border: 1.5px solid var(--line); }
  .family-filter { display: inline-flex; align-items: center; gap: 8px; background: var(--paper); padding: 6px 12px 6px 7px; }
  .family-filter.pressed { background: #e9ddff; border-color: #bba5f4; color: var(--purple-deep); box-shadow: 0 2px 0 #d1bff5; }
  .family-filter:hover { background: #f0e5ff; }
  .family-icon { display: inline-grid; place-items: center; width: 36px; height: 36px; border-radius: 10px; background: #d7c4ff; color: var(--purple-deep); }
  .kid-card { display: flex; align-items: center; gap: 2px; border-color: color-mix(in srgb, var(--kid-fill), var(--kid-line) 29%); background: color-mix(in srgb, var(--kid-fill), #fffefa 54%); }
  .kid-card.selected { box-shadow: 0 2px 0 var(--kid-line); border-color: var(--kid-line); }
  .kid-filter { display: inline-flex; align-items: center; gap: 8px; min-height: 50px; max-width: 250px; padding: 5px 7px; border: 0; border-radius: 12px; background: transparent; text-align: start; font-weight: inherit; }
  .kid-filter span:not(:global(.avatar)) { overflow-wrap: anywhere; }
  .kid-filter:hover { background: var(--kid-fill); }
  .kid-profile { width: 36px; height: 36px; margin-right: 4px; }
  .add-child { display: inline-flex; align-items: center; gap: 7px; padding: 6px 12px; border-style: dashed; border-color: #b8a8d8; background: transparent; color: var(--purple-deep); }
  .add-child:hover { background: var(--lavender); }
  .growth-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(235px, 27%); gap: 22px; align-items: start; }
  .profile-grid { margin-top: 22px; }
  h2 { font-size: 26px; letter-spacing: -.015em; line-height: 1.15; }
  .latest h2 { margin: 0 0 11px; font-size: 24px; }
  .latest-cards { display: grid; gap: 13px; max-height: 405px; overflow: auto; border-radius: 16px; }
  .reading-card {
    padding: 13px 15px 14px;
    background: color-mix(in srgb, var(--kid-fill), #fffefa 22%);
    border: 1.5px solid color-mix(in srgb, var(--kid-fill), var(--kid-line) 38%);
    border-radius: 17px;
  }
  .reading-header { display: flex; gap: 10px; align-items: center; min-width: 0; }
  .reading-header > div { flex: 1; min-width: 0; }
  .reading-header a:not(.icon-button) { display: block; width: fit-content; font-size: 16px; font-weight: 900; overflow-wrap: anywhere; }
  .reading-header a:not(.icon-button):hover { text-decoration: underline; }
  .reading-header p { color: #514963; font-size: 12px; margin-top: 1px; }
  .readings { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 10px 0 0; padding-top: 9px; border-top: 1px solid color-mix(in srgb, var(--kid-fill), var(--kid-line) 32%); }
  .readings > div + div { border-left: 1px solid color-mix(in srgb, var(--kid-fill), var(--kid-line) 32%); padding-left: 12px; }
  .readings dt { display: flex; align-items: center; gap: 5px; font-size: 12px; color: #514963; font-weight: 740; }
  .readings dd { margin: 2px 0 0; }
  .reading-value { font-family: var(--heading); font-size: clamp(23px, 2.6vw, 31px); font-weight: 610; line-height: 1.04; letter-spacing: -.025em; overflow-wrap: anywhere; }
  .reading-value span { font-family: 'Nunito Variable', sans-serif; font-size: 12px; font-weight: 790; letter-spacing: 0; color: #514963; }
  .readings small { display: block; color: #514963; font-size: 11px; }
  .change { display: flex; align-items: center; gap: 3px; margin-top: 4px; color: #4a3274; font-size: 11px; font-weight: 850; }
  .change.negative { color: #913d52; }
  .missing-reading { margin-top: 12px; min-height: 34px; font-size: 12px; }
  .history { margin-top: 24px; }
  .history-heading { padding: 18px 22px 15px; }
  .history-empty { padding: 4px 22px 22px; color: var(--muted); font-size: 14px; }
  .history-percentile { color: var(--muted); font-size: 12px; }
  .table-scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; text-align: left; font-size: 13px; }
  th, td { padding: 10px 12px; white-space: nowrap; }
  th:first-child, td:first-child { padding-left: 22px; }
  th:last-child, td:last-child { padding-right: 22px; }
  thead { background: #f3ebff; color: #584675; }
  thead th { font-size: 11px; font-weight: 850; }
  tbody tr + tr { border-top: 1px solid #f0e9f6; }
  tbody th { font-weight: 820; }
  tbody tr:hover { background: #fbf6ff; }
  .table-child { display: inline-flex; align-items: center; gap: 8px; }
  .table-child:hover { text-decoration: underline; }
  .actions { text-align: right; }
  .history-footer { display: flex; align-items: center; gap: 4px; justify-content: flex-end; padding: 6px 16px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; }
  .history-footer span { margin-right: 5px; }

  @media (max-width: 820px) {
    .growth-grid { grid-template-columns: minmax(0, 1fr); gap: 17px; }
    .latest-cards { grid-template-columns: repeat(auto-fit, minmax(min(215px, 100%), 1fr)); max-height: none; overflow: visible; }
    .story-hero { min-height: 230px; }
  }
  @media (max-width: 540px) {
    .history-percentile { display: block; }
    .hero { padding: 21px 19px; border-radius: 20px; }
    .story-hero { min-height: 217px; }
    .story-hero .hero-copy { width: 56%; }
    .story-hero h1 { font-size: clamp(31px, 8.8vw, 46px); }
    .hero p { margin-top: 11px; }
    .story-hero p { max-width: 28ch; }
    .hero-art { inset: auto -2% -2px auto; width: 53%; height: 96%; }
    .hero-art::before { inset: 8% 0 -35% 2%; }
    .hero-art img { object-fit: contain; object-position: right bottom; }
    .profile-hero { flex-wrap: wrap; min-height: 0; }
    .profile-edit { min-height: 36px; }
    .roster { margin: 21px 0 19px; }
    .filter-buttons { gap: 8px; }
    .history-heading { padding-inline: 15px; }
    th:first-child, td:first-child { padding-left: 14px; }
    th:last-child, td:last-child { padding-right: 14px; }
  }
</style>
