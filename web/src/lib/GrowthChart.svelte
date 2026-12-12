<script lang="ts">
  import { Chart, LineController, LineElement, PointElement, LinearScale, Filler, Tooltip } from 'chart.js';
  import { ChevronDown, Ruler, Scale } from '@lucide/svelte';
  import { growthPercentile, growthReferenceUrl, percentileLabel } from './growth-percentiles';
  import { ageLabel, calendarTick, chartModes, childColor, dateLabel, durationLabel, growthSeries, measurementValue, metrics } from './journal';
  import type { ChartMode, Child, GrowthPoint, Measurement, Metric } from './journal';

  Chart.register(LineController, LineElement, PointElement, LinearScale, Filler, Tooltip);

  let { children, measurements }: { children: Child[]; measurements: Measurement[] } = $props();
  const descriptionId = $props.id();
  let preferredMetric = $state<Metric>();
  const hasHeight = $derived(measurements.some(({ heightCm }) => heightCm !== null));
  const hasWeight = $derived(measurements.some(({ weightKg }) => weightKg !== null));
  const metric = $derived(preferredMetric ?? (!hasHeight && hasWeight ? 'weightKg' : 'heightCm'));
  let mode = $state<ChartMode>('age');
  let showPercentiles = $state(false);
  let canvas = $state<HTMLCanvasElement>();
  const axisMode = $derived(showPercentiles ? 'age' : mode);
  const readings = $derived(growthSeries(children, measurements, metric, axisMode));
  const series = $derived(showPercentiles ? readings.flatMap(({ child, points }) => {
    const percentiles = points.flatMap((point) => {
      const rank = growthPercentile(child, point.measurement, metric);
      return rank === null ? [] : [{ ...point, y: rank }];
    });
    return percentiles.length ? [{ child, points: percentiles }] : [];
  }) : readings);
  const hasUnranked = $derived(showPercentiles && series.length > 0 &&
    readings.reduce((count, { points }) => count + points.length, 0) > series.reduce((count, { points }) => count + points.length, 0));
  const onlyFirstReadings = $derived(axisMode === 'change' && series.every(({ points }) => points.length === 1));

  $effect(() => {
    const metricKey = metric;
    const currentMetric = metrics[metricKey];
    const currentMode = axisMode;
    const percentiles = showPercentiles;
    if (!canvas || series.length === 0) return;

    const minX = Math.min(...series.map(({ points }) => points[0].x));
    const maxX = Math.max(...series.map(({ points }) => points[points.length - 1].x));
    const span = maxX - minX;
    const stepSize = span > 96 ? 24 : span > 45 ? 12 : span > 18 ? 6 : span > 6 ? 3 : 1;
    const useMonthTicks = currentMode !== 'calendar' && span >= 1;
    const calendar = currentMode === 'calendar';
    const xRange = calendar
      ? (span === 0 ? { min: minX - 2, max: maxX + 2 } : { grace: '5%' })
      : (span === 0 ? { min: Math.max(0, Math.floor(minX) - 1), max: Math.ceil(maxX) + 1 }
        : span < 1 ? { min: Math.floor(minX), max: Math.floor(maxX) + 1 } : {});

    const chart = new Chart<'line', GrowthPoint[]>(canvas, {
      type: 'line',
      data: {
        datasets: series.map(({ child, points }, index) => {
          const { line } = childColor(child.id);
          return {
            label: child.name,
            data: points,
            borderColor: line,
            borderDash: index % 2 ? [6, 4] : [],
            backgroundColor: (context) => {
              const { ctx, chartArea } = context.chart;
              if (!chartArea) return line + '10';
              const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
              gradient.addColorStop(0, line + '2b');
              gradient.addColorStop(1, line + '00');
              return gradient;
            },
            borderWidth: 2.8,
            pointBackgroundColor: '#fffefa',
            pointBorderWidth: 2,
            pointRadius: ({ dataIndex }) => dataIndex === points.length - 1 ? 5.5 : 4,
            pointHoverRadius: 7,
            pointHoverBackgroundColor: line,
            showLine: points.length > 1,
            cubicInterpolationMode: 'monotone',
            fill: points.length > 1 && currentMode !== 'change' && !percentiles ? 'start' : false
          };
        })
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        normalized: false,
        parsing: false,
        layout: { padding: { top: 4, right: 8 } },
        interaction: { mode: 'nearest', intersect: false },
        font: { family: 'Nunito Variable, sans-serif', size: 12, weight: 750 },
        scales: {
          x: {
            type: 'linear',
            bounds: useMonthTicks ? 'ticks' : 'data',
            ...xRange,
            title: { display: true, text: chartModes[currentMode].axis, color: '#604e77', font: { weight: 800 }, padding: { top: 12 } },
            grid: { display: false },
            border: { color: '#e8ddf1' },
            ticks: {
              stepSize: useMonthTicks ? stepSize : undefined,
              precision: 0,
              maxTicksLimit: 8,
              minRotation: 0,
              maxRotation: 0,
              padding: 8,
              color: '#625673',
              callback(value) {
                const x = Number(value);
                return calendar ? calendarTick(x) : x === 0 ? '0m' : durationLabel(x);
              }
            }
          },
          y: {
            type: 'linear',
            ...(percentiles ? { min: 0, max: 100 } : { grace: '8%' }),
            beginAtZero: currentMode === 'change',
            border: { display: false, dash: [4, 4] },
            grid: { color: ({ tick }) => percentiles && tick.value === 50 ? '#9c81d1' : '#e8ddf1', drawTicks: false },
            ticks: { stepSize: percentiles ? 25 : undefined, maxTicksLimit: 6, padding: 12, color: '#625673' }
          }
        },
        plugins: {
          tooltip: {
            backgroundColor: '#332055',
            padding: 11,
            displayColors: false,
            callbacks: {
              title: () => '',
              label(item) {
                const point = item.raw as GrowthPoint;
                if (percentiles) return `${item.dataset.label}: ${percentileLabel(point.y)}`;
                const sign = currentMode === 'change' && point.y > 0 ? '+' : '';
                return `${item.dataset.label}: ${sign}${measurementValue(point.y)} ${currentMetric.unit}`;
              },
              afterLabel(item) {
                const { measurement } = item.raw as GrowthPoint;
                const child = series[item.datasetIndex].child;
                const dateAndAge = `${dateLabel(measurement.measuredOn)} · ${ageLabel(child.birthDate, measurement.measuredOn)} old`;
                const reading = measurement[metricKey];
                const rank = growthPercentile(child, measurement, metricKey);
                const rankLabel = rank === null ? '' : percentileLabel(rank);
                if (reading !== null && (percentiles || currentMode === 'change')) {
                  const suffix = !percentiles && rankLabel ? ` (${rankLabel})` : '';
                  return [`Reading: ${measurementValue(reading)} ${currentMetric.unit}${suffix}`, dateAndAge];
                }
                return rankLabel ? [rankLabel, dateAndAge] : dateAndAge;
              }
            }
          }
        }
      }
    });
    return () => chart.destroy();
  });
</script>

<section class="panel chart-panel" aria-labelledby={descriptionId + '-heading'}>
  <div class="chart-head">
    <div>
      <h2 id={descriptionId + '-heading'}>Growth chart</h2>
      {#if showPercentiles}
        <p id={descriptionId}>See how each reading compares with the WHO reference for the same age and sex.</p>
      {:else if series.length}
        <p id={descriptionId}>{onlyFirstReadings ? `Each point is a first reading. Add a second ${metrics[metric].label.toLowerCase()} reading for a child to see their change.` : chartModes[mode].caption}</p>
      {/if}
    </div>
    {#if !showPercentiles}
      <label class="mode-picker">
        <select bind:value={mode} aria-label="Compare measurements" disabled={!series.length}>
          {#each Object.entries(chartModes) as [value, option] (value)}
            <option {value}>{option.label}</option>
          {/each}
        </select>
        <ChevronDown size={15} aria-hidden="true" />
      </label>
    {/if}
  </div>

  <div class="chart-controls">
    <div class="chart-options">
      <div class="chart-tabs metric-tabs" role="group" aria-label="Measurement type">
        <button type="button" class:current={metric === 'heightCm'} aria-pressed={metric === 'heightCm'} onclick={() => preferredMetric = 'heightCm'}>
          <Ruler size={15} /> Height
        </button>
        <button type="button" class:current={metric === 'weightKg'} aria-pressed={metric === 'weightKg'} onclick={() => preferredMetric = 'weightKg'}>
          <Scale size={15} /> Weight
        </button>
      </div>
      <div class="chart-tabs value-tabs" role="group" aria-label="Chart values">
        <button type="button" class:current={!showPercentiles} aria-pressed={!showPercentiles} onclick={() => showPercentiles = false}>Measurements</button>
        <button type="button" class:current={showPercentiles} aria-pressed={showPercentiles} onclick={() => showPercentiles = true}>Percentiles</button>
      </div>
    </div>
    {#if series.length}
      <ul class="legend" aria-label="Chart legend">
        {#each series as { child, points }, index (child.id)}
          <li><span class:point={points.length === 1} class:dashed={index % 2 && points.length > 1} style:--series={childColor(child.id).line}></span>{child.name}</li>
        {/each}
      </ul>
    {/if}
  </div>

  {#if series.length}
    <div class="chart-unit">
      {#if showPercentiles}{metrics[metric].label} percentile
      {:else}{mode === 'change' ? 'Change in ' + metrics[metric].label.toLowerCase() : metrics[metric].label} ({metrics[metric].unit}){/if}
    </div>
    <div class="canvas-frame" role="img" aria-label={`${metrics[metric].label} ${showPercentiles ? 'percentile ' : ''}chart for ${series.map(({ child }) => child.name).join(', ')}. Values are in measurement history.`} aria-describedby={descriptionId}>
      <canvas bind:this={canvas} aria-hidden="true"></canvas>
    </div>
  {:else}
    <div class="chart-empty">
      {#if metric === 'heightCm'}<Ruler size={25} />{:else}<Scale size={25} />{/if}
      <p>{showPercentiles && readings.length ? `No ${metrics[metric].label.toLowerCase()} percentiles are available for these readings.` : `No ${metrics[metric].label.toLowerCase()} measurements yet.`}</p>
    </div>
  {/if}
  {#if hasUnranked}<p class="percentile-note">Some readings fall outside the reference or have no matching chart.</p>{/if}
  {#if showPercentiles || measurements.length}
    <details class="percentile-help">
      <summary>About percentiles</summary>
      <p>The 50th percentile is the midpoint. For example, at the 60th percentile, about 60 in 100 children of the same age and sex in the reference had a reading at or below that value.</p>
      <p>The WHO tables cover height through 19 years 0 months and weight through 10 years 0 months. Sprout uses the boys’ or girls’ chart based on the profile. It uses lying length before age 2 and standing height from age 2.</p>
      <p><a href="https://www.who.int/tools/child-growth-standards">WHO child growth standards</a> · <a href={growthReferenceUrl}>WHO reference for ages 5 to 19</a></p>
    </details>
  {/if}
</section>

<style>
  .chart-panel { min-width: 0; padding: 21px 23px 18px; }
  .chart-head, .chart-controls { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
  h2 { font-size: 29px; letter-spacing: -.02em; line-height: 1.06; }
  .chart-head p { margin-top: 6px; color: var(--muted); font-size: 14px; }
  .mode-picker { display: grid; align-items: center; position: relative; flex: 0 0 auto; }
  .mode-picker select { appearance: none; background: var(--lavender); border: 1px solid #d7c7f4; border-radius: 10px; padding: 8px 32px 8px 12px; font-size: 13px; font-weight: 850; color: var(--purple-deep); min-height: 38px; }
  .mode-picker select:disabled { opacity: .56; cursor: default; }
  .mode-picker :global(svg) { position: absolute; right: 9px; pointer-events: none; color: var(--purple-deep); }
  .chart-controls { margin: 17px 0 16px; align-items: center; flex-wrap: wrap; }
  .chart-options { display: flex; flex-wrap: wrap; gap: 8px; }
  .chart-tabs { display: flex; gap: 3px; padding: 3px; background: #f3ecff; border: 1px solid #e6d8fb; border-radius: 13px; }
  .chart-tabs button { display: flex; align-items: center; gap: 6px; padding: 7px 11px; border: 0; border-radius: 9px; background: transparent; font-size: 13px; font-weight: 850; color: var(--muted); }
  .chart-tabs button:hover { background: #e9dcff; }
  .metric-tabs button.current { background: var(--yellow); color: #4b3056; box-shadow: 0 2px 0 #e9b554; }
  .value-tabs button.current { background: #fffefa; color: var(--purple-deep); box-shadow: 0 2px 0 #dac9f3; }
  .legend { display: flex; flex-wrap: wrap; gap: 7px 10px; padding: 0; margin: 0; list-style: none; }
  .legend li { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 850; overflow-wrap: anywhere; border-radius: 8px; padding: 3px 7px; background: #f8f2fc; }
  .legend span { display: block; width: 13px; flex: 0 0 13px; border-top: 3px solid var(--series); border-radius: 2px; }
  .legend span.dashed { border-top-style: dashed; }
  .legend span.point { width: 9px; height: 9px; flex-basis: 9px; border: 2px solid var(--series); border-radius: 50%; }
  .chart-unit { color: var(--muted); font-size: 12px; font-weight: 850; margin-bottom: 3px; }
  .canvas-frame { height: 249px; position: relative; width: 100%; }
  .chart-empty { display: grid; place-content: center; justify-items: center; text-align: center; gap: 10px; min-height: 235px; border-radius: 13px; color: var(--muted); background: #faf2ff; font-size: 14px; }
  .percentile-note, .percentile-help { font-size: 13px; color: var(--muted); }
  .percentile-note { margin-top: 5px; }
  .percentile-help { margin-top: 9px; }
  .percentile-help summary { width: fit-content; cursor: pointer; color: var(--purple-deep); font-weight: 850; }
  .percentile-help p { margin-top: 7px; max-width: 64ch; }
  .percentile-help a { text-decoration: underline; color: var(--purple-deep); }
  @media (max-width: 500px) {
    .chart-panel { padding-inline: 14px; }
    .chart-head { display: grid; grid-template-columns: minmax(0, 1fr) auto; row-gap: 6px; align-items: center; }
    .chart-head > div { display: contents; }
    .chart-head h2 { grid-area: 1 / 1; font-size: 26px; }
    .chart-head p { grid-area: 2 / 1 / 3 / -1; margin-top: 0; }
    .mode-picker { grid-area: 1 / 2; }
    .canvas-frame { height: 215px; }
  }
</style>
