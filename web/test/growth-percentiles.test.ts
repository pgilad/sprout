import assert from 'node:assert/strict';
import { test } from 'node:test';
import { growthPercentile, percentileLabel, usesLength } from '../src/lib/growth-percentiles.ts';
import type { Child, Measurement } from '../src/lib/journal.ts';

const girl: Child = {
  id: 1, name: 'Example', gender: 'girl', birthDate: '2002-10-17',
  hasPhoto: false, photoVersion: 0
};
const example: Measurement = {
  id: 1, childId: 1, measuredOn: '2008-10-17', heightCm: 115, weightKg: 20
};

test('matches the published WHO AnthroPlus worked example', () => {
  // See the anthropometric calculator example in the WHO AnthroPlus manual.
  const height = growthPercentile(girl, example, 'heightCm');
  const weight = growthPercentile(girl, example, 'weightKg');
  assert.ok(height !== null && Math.abs(height - 49.0) < 0.2);
  assert.ok(weight !== null && Math.abs(weight - 47.8) < 0.2);
});

test('uses the correct reference at birth and the length-to-height transition', () => {
  const boy: Child = { ...girl, gender: 'boy', birthDate: '2020-01-01' };
  const birth: Measurement = { ...example, measuredOn: boy.birthDate, heightCm: 49.8842, weightKg: 3.3464 };
  assert.equal(growthPercentile(boy, birth, 'heightCm'), 50);
  assert.equal(growthPercentile(boy, birth, 'weightKg'), 50);
  const girlAtBirth = { ...girl, birthDate: boy.birthDate };
  assert.equal(growthPercentile(girlAtBirth, { ...birth, heightCm: 49.1477 }, 'heightCm'), 50);
  assert.equal(usesLength(boy.birthDate, '2021-12-31'), true);
  assert.equal(usesLength(boy.birthDate, '2022-01-01'), false);
  const transition = { ...birth, measuredOn: '2025-02-01', heightCm: 110.3 };
  assert.ok(growthPercentile(boy, transition, 'heightCm') !== null);
});

test('keeps missing or unsupported readings unranked', () => {
  assert.equal(growthPercentile(girl, { ...example, weightKg: null }, 'weightKg'), null);
  assert.equal(growthPercentile({ ...girl, gender: 'unspecified' }, example, 'heightCm'), null);
  assert.equal(growthPercentile(girl, { ...example, measuredOn: '2002-10-16' }, 'heightCm'), null);
  const lastWeightMonth = { ...example, measuredOn: '2012-11-01' };
  assert.ok(growthPercentile(girl, lastWeightMonth, 'weightKg') !== null);
  const teen = { ...example, measuredOn: '2016-10-17' };
  assert.equal(growthPercentile(girl, teen, 'weightKg'), null);
  assert.ok(growthPercentile(girl, teen, 'heightCm') !== null);
  assert.equal(growthPercentile(girl, { ...example, measuredOn: '2022-10-17' }, 'heightCm'), null);
});

test('labels the extremes without implying a precise rank', () => {
  const low = growthPercentile(girl, { ...example, weightKg: 1 }, 'weightKg');
  const high = growthPercentile(girl, { ...example, weightKg: 100 }, 'weightKg');
  assert.ok(low !== null && high !== null);
  assert.equal(percentileLabel(low), 'below 1st percentile');
  assert.equal(percentileLabel(high), 'above 99th percentile');
  assert.equal(percentileLabel(62.1), '62nd percentile');
  assert.equal(percentileLabel(13), '13th percentile');
});
