<script setup lang="ts">
import { computed, ref } from 'vue';
import type { SpecExecution, Worker } from '../types';
import { formatDuration, shortSpec } from '../format';

const props = defineProps<{
  workers: Worker[];
  specs: SpecExecution[];
  runStartedAt: string | null;
  runFinishedAt: string | null;
  balanceScore: number;
  speedup: number;
}>();

const emit = defineEmits<{
  (e: 'select-spec', spec: SpecExecution): void;
}>();

const hovered = ref<{ spec: SpecExecution; x: number; y: number } | null>(null);

const timelineBounds = computed(() => {
  const starts: number[] = [];
  const ends: number[] = [];
  const now = Date.now();
  if (props.runStartedAt) starts.push(Date.parse(props.runStartedAt));
  for (const s of props.specs) {
    if (s.started_at) starts.push(Date.parse(s.started_at));
    if (s.finished_at) ends.push(Date.parse(s.finished_at));
    else if (s.started_at && s.status === 'claimed') {
      ends.push(Math.max(now, Date.parse(s.started_at) + Math.min(s.estimated_duration_ms, 90_000)));
    }
  }
  if (props.runFinishedAt) ends.push(Date.parse(props.runFinishedAt));
  const min = starts.length > 0 ? Math.min(...starts) : now - 60_000;
  const max = ends.length > 0 ? Math.max(...ends) : min + 60_000;
  return { min, max: Math.max(max, min + 5_000), span: Math.max(max - min, 5_000) };
});

const ticks = computed(() => {
  const count = 4;
  return Array.from({ length: count + 1 }, (_, i) => {
    const pct = (i / count) * 100;
    const ms = (i / count) * timelineBounds.value.span;
    return { pct, label: i === 0 ? '0s' : formatDuration(ms) };
  });
});

const rows = computed(() => {
  return props.workers.map((worker) => {
    const workerSpecs = props.specs
      .filter((s) => s.worker_id === worker.id && s.started_at)
      .sort((a, b) => Date.parse(a.started_at!) - Date.parse(b.started_at!));
    const totalMs = workerSpecs.reduce((acc, s) => acc + (s.actual_duration_ms ?? 0), 0);
    return {
      worker,
      totalMs,
      bars: workerSpecs.map((spec) => {
        const sMs = Date.parse(spec.started_at!);
        const eMs = spec.finished_at
          ? Date.parse(spec.finished_at)
          : Math.max(sMs + 2000, timelineBounds.value.max);
        const leftPct = Math.max(0, ((sMs - timelineBounds.value.min) / timelineBounds.value.span) * 100);
        const widthPct = Math.max(1.2, Math.min(100 - leftPct, ((eMs - sMs) / timelineBounds.value.span) * 100));
        return { spec, leftPct, widthPct };
      }),
    };
  });
});

function onEnter(e: MouseEvent, spec: SpecExecution) {
  hovered.value = { spec, x: e.clientX, y: e.clientY };
}
function onMove(e: MouseEvent) {
  if (hovered.value) hovered.value.x = e.clientX;
  if (hovered.value) hovered.value.y = e.clientY;
}
function onLeave() {
  hovered.value = null;
}
</script>

<template>
  <div class="timeline-card panel">
    <div class="panel-header">
      <div>
        <h3 class="panel-title">Parallel Worker Timeline (LPT Balanced)</h3>
        <div class="timeline-sub">
          Each GitLab CI job pulls the longest remaining spec until the queue drains.
        </div>
      </div>
      <div class="timeline-stats">
        <span class="stat-pill">Balance <strong>{{ balanceScore }}%</strong></span>
        <span class="stat-pill">Speedup <strong>{{ speedup }}x</strong></span>
      </div>
    </div>
    <div class="panel-body">
      <div v-if="workers.length === 0" class="empty-state">No workers registered for this run yet.</div>
      <div v-else class="gantt">
        <div class="gantt-axis-row">
          <div class="gantt-label-col" />
          <div class="gantt-axis">
            <span
              v-for="tick in ticks"
              :key="tick.pct"
              class="gantt-tick mono"
              :style="{ left: tick.pct + '%' }"
            >
              {{ tick.label }}
            </span>
          </div>
          <div class="gantt-dur-col">Total</div>
        </div>

        <div v-for="row in rows" :key="row.worker.id" class="gantt-row">
          <div class="gantt-label-col">
            <div class="worker-title mono">{{ row.worker.worker_name }}</div>
            <div class="worker-meta">{{ row.worker.specs_completed }} specs · {{ row.worker.status }}</div>
          </div>
          <div class="gantt-track">
            <div
              v-for="tick in ticks"
              :key="tick.pct"
              class="gantt-gridline"
              :style="{ left: tick.pct + '%' }"
            />
            <button
              v-for="bar in row.bars"
              :key="bar.spec.id"
              type="button"
              class="gantt-bar"
              :class="`bar-${bar.spec.status}`"
              :style="{ left: bar.leftPct + '%', width: bar.widthPct + '%' }"
              @mouseenter="onEnter($event, bar.spec)"
              @mousemove="onMove"
              @mouseleave="onLeave"
              @click="emit('select-spec', bar.spec)"
            >
              <span v-if="bar.widthPct > 11" class="bar-label mono">{{ shortSpec(bar.spec.spec_path).split('/').pop() }}</span>
            </button>
          </div>
          <div class="gantt-dur-col mono tabular">{{ formatDuration(row.totalMs) }}</div>
        </div>
      </div>

      <div class="legend-row">
        <span class="legend-item"><i class="dot dot-pass" /> Passed</span>
        <span class="legend-item"><i class="dot dot-flaky" /> Flaky (passed on retry)</span>
        <span class="legend-item"><i class="dot dot-fail" /> Failed</span>
        <span class="legend-item"><i class="dot dot-run" /> Running</span>
      </div>
    </div>

    <Teleport to="body">
      <div
        v-if="hovered"
        class="gantt-tooltip"
        :style="{ left: Math.min(hovered.x + 14, 1200) + 'px', top: hovered.y + 14 + 'px' }"
      >
        <div class="mono tip-spec">{{ shortSpec(hovered.spec.spec_path) }}</div>
        <div class="tip-row">
          <span>Status:</span>
          <strong>{{ hovered.spec.status }}</strong>
        </div>
        <div class="tip-row">
          <span>Actual:</span>
          <strong class="mono">{{ formatDuration(hovered.spec.actual_duration_ms) }}</strong>
        </div>
        <div class="tip-row">
          <span>Estimated:</span>
          <strong class="mono">{{ formatDuration(hovered.spec.estimated_duration_ms) }}</strong>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.timeline-sub {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 2px;
}
.timeline-stats {
  display: flex;
  gap: 8px;
}
.stat-pill {
  padding: 4px 10px;
  border-radius: 6px;
  background: var(--surface-subtle);
  border: 1px solid var(--border);
  font-size: 12px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}
.stat-pill strong {
  color: var(--text);
  margin-left: 4px;
}
.gantt {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.gantt-axis-row,
.gantt-row {
  display: grid;
  grid-template-columns: 170px 1fr 72px;
  gap: 12px;
  align-items: center;
}
.gantt-axis-row {
  font-size: 11px;
  color: var(--text-muted);
  padding-bottom: 4px;
}
.gantt-axis {
  position: relative;
  height: 16px;
}
.gantt-tick {
  position: absolute;
  transform: translateX(-50%);
  font-size: 11px;
  color: var(--text-muted);
  white-space: nowrap;
}
.gantt-tick:first-child {
  transform: translateX(0);
}
.gantt-tick:last-child {
  transform: translateX(-100%);
}
.worker-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.worker-meta {
  font-size: 11px;
  color: var(--text-muted);
}
.gantt-track {
  position: relative;
  height: 30px;
  background: var(--surface-subtle);
  border-radius: 6px;
  border: 1px solid var(--border);
  overflow: hidden;
}
.gantt-gridline {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--border);
  opacity: 0.65;
}
.gantt-bar {
  position: absolute;
  top: 4px;
  bottom: 4px;
  border: 1px solid rgba(255, 255, 255, 0.45);
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  padding: 0 6px;
  overflow: hidden;
  color: #fff;
  transition: filter 0.12s ease, transform 0.12s ease;
}
.gantt-bar:hover {
  filter: brightness(1.08);
  z-index: 3;
}
.bar-passed { background: var(--pass); }
.bar-flaky { background: var(--flaky); }
.bar-failed { background: var(--fail); }
.bar-claimed { background: var(--run); }
.bar-label {
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gantt-dur-col {
  text-align: right;
  font-size: 12px;
  color: var(--text-secondary);
}
.legend-row {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
  font-size: 12px;
  color: var(--text-muted);
  flex-wrap: wrap;
}
.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.dot {
  width: 9px;
  height: 9px;
  border-radius: 3px;
  display: inline-block;
}
.dot-pass { background: var(--pass); }
.dot-flaky { background: var(--flaky); }
.dot-fail { background: var(--fail); }
.dot-run { background: var(--run); }
.gantt-tooltip {
  position: fixed;
  z-index: 200;
  background: var(--text);
  color: var(--surface);
  padding: 9px 12px;
  border-radius: 8px;
  font-size: 12px;
  box-shadow: var(--shadow-lg);
  pointer-events: none;
  max-width: 280px;
}
.tip-spec {
  font-weight: 600;
  margin-bottom: 5px;
  font-size: 11.5px;
}
.tip-row {
  display: flex;
  justify-content: space-between;
  gap: 14px;
  opacity: 0.92;
}
@media (max-width: 720px) {
  .gantt-axis-row,
  .gantt-row {
    grid-template-columns: 110px 1fr 56px;
    gap: 8px;
  }
}
</style>
