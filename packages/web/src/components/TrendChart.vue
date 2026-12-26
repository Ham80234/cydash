<script setup lang="ts">
import { computed, ref } from 'vue';
import { formatDuration } from '../format';

interface TrendPoint {
  day: string;
  totalRuns: number;
  passedRuns: number;
  failedRuns: number;
  passRate: number;
  avgDurationMs: number;
  flakyTests: number;
}

const props = defineProps<{
  trends: TrendPoint[];
}>();

const mode = ref<'passRate' | 'duration'>('passRate');
const hoveredIdx = ref<number | null>(null);

const W = 680;
const H = 200;
const PAD = { top: 18, right: 20, bottom: 28, left: 46 };
const innerW = W - PAD.left - PAD.right;
const innerH = H - PAD.top - PAD.bottom;

const maxVal = computed(() => {
  if (mode.value === 'passRate') return 100;
  const max = Math.max(...props.trends.map((t) => t.avgDurationMs), 10_000);
  return Math.ceil(max / 30_000) * 30_000;
});

const coords = computed(() => {
  const n = props.trends.length;
  if (n === 0) return [];
  return props.trends.map((t, i) => {
    const x = n === 1 ? PAD.left + innerW / 2 : PAD.left + (i / (n - 1)) * innerW;
    const val = mode.value === 'passRate' ? t.passRate : t.avgDurationMs;
    const y = PAD.top + innerH - (val / maxVal.value) * innerH;
    return { x, y, val, point: t };
  });
});

const linePath = computed(() =>
  coords.value.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' '),
);

const areaPath = computed(() => {
  if (coords.value.length < 2) return '';
  const first = coords.value[0];
  const last = coords.value[coords.value.length - 1];
  const baseY = PAD.top + innerH;
  return `${linePath.value} L ${last.x.toFixed(1)} ${baseY} L ${first.x.toFixed(1)} ${baseY} Z`;
});

const yTicks = computed(() => {
  const vals = [0, 0.5, 1].map((r) => Math.round(maxVal.value * r));
  return vals.map((v) => ({
    y: PAD.top + innerH - (v / maxVal.value) * innerH,
    label: mode.value === 'passRate' ? `${v}%` : formatDuration(v),
  }));
});

function shortDate(day: string): string {
  const [, m, d] = day.split('-');
  return `${Number(m)}/${Number(d)}`;
}
</script>

<template>
  <div class="panel">
    <div class="panel-header">
      <h3 class="panel-title">Pipeline Trend</h3>
      <div class="chip-row">
        <button class="chip" :class="{ active: mode === 'passRate' }" type="button" @click="mode = 'passRate'">
          Pass rate
        </button>
        <button class="chip" :class="{ active: mode === 'duration' }" type="button" @click="mode = 'duration'">
          Wall duration
        </button>
      </div>
    </div>
    <div class="panel-body">
      <div v-if="trends.length === 0" class="empty-state">No trend data in this window yet.</div>
      <div v-else class="chart-wrap">
        <svg :viewBox="`0 0 ${W} ${H}`" class="chart-svg" preserveAspectRatio="xMidYMid meet">
          <defs>
            <linearGradient id="cydashArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" :stop-color="mode === 'passRate' ? '#0f766e' : '#2563eb'" stop-opacity="0.22" />
              <stop offset="100%" :stop-color="mode === 'passRate' ? '#0f766e' : '#2563eb'" stop-opacity="0" />
            </linearGradient>
          </defs>

          <g v-for="t in yTicks" :key="t.y">
            <line :x1="PAD.left" :x2="W - PAD.right" :y1="t.y" :y2="t.y" stroke="var(--border)" stroke-dasharray="3 3" />
            <text :x="PAD.left - 8" :y="t.y + 4" text-anchor="end" class="axis-text">{{ t.label }}</text>
          </g>

          <path v-if="areaPath" :d="areaPath" fill="url(#cydashArea)" />
          <path
            v-if="linePath"
            :d="linePath"
            fill="none"
            :stroke="mode === 'passRate' ? 'var(--accent)' : 'var(--run)'"
            stroke-width="2.2"
            stroke-linejoin="round"
            stroke-linecap="round"
          />

          <g v-for="(c, idx) in coords" :key="c.point.day">
            <text :x="c.x" :y="H - 6" text-anchor="middle" class="axis-text">
              {{ idx % Math.max(1, Math.floor(coords.length / 6)) === 0 || idx === coords.length - 1 ? shortDate(c.point.day) : '' }}
            </text>
            <circle
              :cx="c.x"
              :cy="c.y"
              :r="hoveredIdx === idx ? 5.5 : 3.5"
              :fill="mode === 'passRate' ? 'var(--accent)' : 'var(--run)'"
              stroke="var(--surface)"
              stroke-width="2"
              style="cursor: pointer"
              @mouseenter="hoveredIdx = idx"
              @mouseleave="hoveredIdx = null"
            />
          </g>
        </svg>

        <div v-if="hoveredIdx !== null && coords[hoveredIdx]" class="chart-readout">
          <strong class="mono">{{ coords[hoveredIdx].point.day }}</strong>
          <span>{{ coords[hoveredIdx].point.totalRuns }} runs</span>
          <span class="pass-txt">{{ coords[hoveredIdx].point.passRate }}% pass</span>
          <span>{{ formatDuration(coords[hoveredIdx].point.avgDurationMs) }} avg</span>
          <span v-if="coords[hoveredIdx].point.flakyTests > 0" class="flaky-txt">
            {{ coords[hoveredIdx].point.flakyTests }} flaky
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chart-wrap {
  position: relative;
}
.chart-svg {
  width: 100%;
  height: auto;
  display: block;
}
.axis-text {
  font-family: var(--font-mono);
  font-size: 10.5px;
  fill: var(--text-muted);
}
.chart-readout {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--border);
  display: flex;
  gap: 14px;
  font-size: 12px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  flex-wrap: wrap;
}
.pass-txt { color: var(--pass); font-weight: 600; }
.flaky-txt { color: var(--flaky); font-weight: 600; }
</style>
