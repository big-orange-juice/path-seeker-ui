<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue';
import { Maximize, Minus, Plus } from 'lucide-vue-next';
import Button from '@/components/shadcn/button/Button.vue';
import { loadAdminAMap } from '@/utils/amap';
import { driverStatusLabels, type DriverLocation, type DriverLocationRecord } from '@/types/driver-location';

interface MapViewport {
  center: [number, number];
  zoom: number;
}

const props = defineProps<{
  rows: DriverLocation[];
  selectedId: string;
  focusRequest: number;
  history: DriverLocationRecord[];
  historyPending: boolean;
  historyError: string;
  expandable?: boolean;
  initialViewport?: MapViewport;
}>();
const emit = defineEmits<{ select: [roomId: string]; overview: []; retryHistory: []; expand: [] }>();
const selected = computed(() => props.rows.find(row => row.roomId === props.selectedId));
const hasPosition = computed(() => selected.value?.longitude != null && selected.value.latitude != null);
const container = useTemplateRef<HTMLDivElement>('container');
const runtime = useRuntimeConfig();
const error = shallowRef('');
const loading = shallowRef(true);
let sdk: any;
let map: any;
let alive = true;
let fitted = false;
let trajectory: any;
let startMarker: any;
let observer: ResizeObserver | undefined;
const markers = new Map<string, { marker: any; content: HTMLButtonElement; nameElement: HTMLSpanElement }>();

function getViewport(): MapViewport | undefined {
  if (!map) return;
  const center = map.getCenter();
  return { center: [center.getLng(), center.getLat()], zoom: map.getZoom() };
}

function setViewport(viewport: MapViewport) {
  map?.setZoomAndCenter(viewport.zoom, viewport.center, true);
}

defineExpose({ getViewport, setViewport });

function zoomBy(delta: number) {
  if (map) map.setZoom(map.getZoom() + delta);
}

function focusSelected() {
  const row = selected.value;
  if (row?.longitude != null && row.latitude != null) map?.setZoomAndCenter(17, [row.longitude, row.latitude]);
}

function fitAllDrivers() {
  fitted = !!markers.size;
  if (fitted) map?.setFitView([...markers.values()].map(entry => entry.marker), false, [55, 55, 55, 55], 17);
}

function renderHistory() {
  if (!map) return;
  if (trajectory) map.remove(trajectory);
  if (startMarker) map.remove(startMarker);
  trajectory = undefined;
  startMarker = undefined;
  if (!selected.value || !props.history.length) return;
  const path = props.history.map(record => [record.longitude, record.latitude]);
  if (path.length > 1) {
    trajectory = new sdk.Polyline({
      path, strokeColor: '#16786b', strokeWeight: 5, strokeOpacity: 0.9,
      showDir: true, lineJoin: 'round', lineCap: 'round', zIndex: 50,
    });
    map.add(trajectory);
  }
  const content = document.createElement('span');
  content.textContent = '起点';
  content.className = 'driver-location-track-start';
  startMarker = new sdk.Marker({
    position: path[0], content, anchor: 'bottom-center', zIndex: 90,
    title: `轨迹起点 · ${new Date(props.history[0]!.sampledAt).toLocaleTimeString('zh-CN')}`,
  });
  map.add(startMarker);
}

function fitHistory() {
  const overlays = [trajectory, startMarker, markers.get(props.selectedId)?.marker].filter(Boolean);
  if (overlays.length) map?.setFitView(overlays, false, [70, 70, 70, 70], 17);
}

function render() {
  if (!map) return;
  const visible = new Set<string>();
  for (const row of props.rows) {
    if (row.longitude === null || row.latitude === null) continue;
    visible.add(row.roomId);
    let entry = markers.get(row.roomId);
    if (!entry) {
      const content = document.createElement('button');
      const nameElement = document.createElement('span');
      content.type = 'button';
      nameElement.className = 'driver-location-marker__name';
      content.append(nameElement);
      const marker = new sdk.Marker({ content, anchor: 'bottom-center', position: [row.longitude, row.latitude] });
      marker.on('click', () => emit('select', row.roomId));
      entry = { marker, content, nameElement };
      markers.set(row.roomId, entry);
      map.add(marker);
    }
    entry.marker.setPosition([row.longitude, row.latitude]);
    entry.marker.setzIndex(row.roomId === props.selectedId ? 200 : 100);
    const name = row.displayName || row.phone || '车夫';
    const label = `${name} · ${driverStatusLabels[row.status]}`;
    entry.nameElement.textContent = name;
    entry.content.title = label;
    entry.content.ariaLabel = label;
    entry.content.className = `driver-location-marker ${row.status === 'online' ? 'is-online' : ''} ${row.roomId === props.selectedId ? 'is-selected' : ''}`;
  }
  for (const [id, entry] of markers) {
    if (!visible.has(id)) { map.remove(entry.marker); markers.delete(id); }
  }
  if (!fitted && markers.size) fitAllDrivers();
}

watch(() => props.rows, render);
watch(() => [props.selectedId, props.focusRequest], () => {
  render();
  if (props.selectedId) focusSelected();
  else fitAllDrivers();
});
watch([() => props.history, () => selected.value?.roomId], renderHistory);
onMounted(async () => {
  try {
    sdk = await loadAdminAMap({ key: String(runtime.public.amapKey || ''), securityCode: String(runtime.public.amapSecurityCode || ''), securityProxy: String(runtime.public.amapSecurityProxy || '') });
    if (!alive || !container.value) return;
    const viewport = props.initialViewport;
    map = new sdk.Map(container.value, { center: viewport?.center ?? [116.38, 39.94], zoom: viewport?.zoom ?? 14, viewMode: '2D', resizeEnable: true });
    observer = new ResizeObserver(() => map?.resize?.());
    observer.observe(container.value);
    fitted = Boolean(viewport);
    render();
    renderHistory();
    if (!viewport) focusSelected();
  } catch (caught) { if (alive) error.value = caught instanceof Error ? caught.message : '地图加载失败'; }
  finally { if (alive) loading.value = false; }
});
onBeforeUnmount(() => { alive = false; observer?.disconnect(); map?.destroy(); markers.clear(); });
</script>

<template>
  <div class="relative isolate overflow-hidden">
    <div ref="container" class="absolute inset-0 z-0" />
    <Button v-if="expandable && !loading && !error" size="icon" variant="outline" class="absolute right-3 top-3 z-10 shadow-sm" aria-label="弹窗放大地图" aria-haspopup="dialog" title="弹窗放大地图" @click="emit('expand')">
      <Maximize class="size-4" aria-hidden="true" />
    </Button>

    <div v-if="selected && !loading && !error" class="absolute left-3 top-3 z-10 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-background/95 px-3 py-2 text-xs shadow-sm" :class="expandable ? 'right-14' : 'right-3'">
      <div class="grid gap-1" aria-live="polite">
        <span class="font-medium">房间 {{ selected.roomCode }} · 最近 1 小时轨迹</span>
        <span v-if="historyError" role="alert" class="text-destructive">{{ historyError }}{{ history.length ? '；当前显示上次获取的轨迹' : '' }}</span>
        <span v-else class="text-muted-foreground">{{ historyPending ? '正在加载轨迹…' : history.length > 1 ? `${history.length} 个定位点 · 绿色线为行驶轨迹` : history.length === 1 ? '仅 1 个定位点，暂未形成轨迹' : '最近 1 小时暂无轨迹' }}{{ hasPosition ? '' : ' · 暂无当前位置' }}</span>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button v-if="historyError" size="sm" variant="outline" :disabled="historyPending" @click="emit('retryHistory')">重试轨迹</Button>
        <Button size="sm" variant="outline" @click="emit('overview')">总览全部车夫</Button>
        <Button size="sm" variant="outline" :disabled="!hasPosition" @click="focusSelected">聚焦当前位置</Button>
        <Button size="sm" variant="outline" :disabled="!history.length" @click="fitHistory">查看完整轨迹</Button>
      </div>
    </div>
    <div v-if="!loading && !error" role="group" aria-label="地图缩放" class="absolute bottom-8 right-3 z-10 grid rounded-md border border-border bg-background p-0.5 shadow-sm">
      <Button size="icon" variant="ghost" aria-label="放大地图" title="放大地图" @click="zoomBy(1)">
        <Plus class="size-4" aria-hidden="true" />
      </Button>
      <Button size="icon" variant="ghost" aria-label="缩小地图" title="缩小地图" @click="zoomBy(-1)">
        <Minus class="size-4" aria-hidden="true" />
      </Button>
    </div>
    <p v-if="loading || error" :role="error ? 'alert' : 'status'" class="absolute left-3 top-3 rounded-md bg-background/95 p-3 text-sm shadow-sm">{{ error || '地图加载中…' }}</p>
  </div>
</template>

<style>
.driver-location-marker {
  position: relative;
  display: block;
  width: 40px;
  height: 64px;
  padding: 0 4px;
  border: 0;
  background: transparent;
  overflow: visible;
  cursor: pointer;
  filter: drop-shadow(0 2px 3px #0004);
}
.driver-location-marker::before {
  content: '';
  position: absolute;
  left: 50%;
  top: 19px;
  height: 40px;
  width: 40px;
  pointer-events: none;
}
.driver-location-marker::before {
  box-sizing: border-box;
  border: 2px solid white;
  border-radius: 50% 50% 50% 3px;
  transform: translateX(-50%) rotate(-45deg);
  background: #64748b;
}
.driver-location-marker__name {
  position: absolute;
  top: 0;
  left: 50%;
  z-index: 2;
  display: block;
  max-width: 140px;
  overflow: hidden;
  padding: 2px 7px;
  border: 1px solid #dbe5df;
  border-radius: 999px;
  background: #fff;
  color: #17202a;
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  text-overflow: ellipsis;
  transform: translateX(-50%);
  white-space: nowrap;
}
.driver-location-marker::after {
  content: '';
  position: absolute;
  top: 19px;
  left: 50%;
  z-index: 1;
  width: 40px;
  height: 40px;
  pointer-events: none;
  background: url('../../assets/icons/driver-tricycle.svg') center / 28px 28px no-repeat;
  transform: translateX(-50%);
}
.driver-location-marker.is-online::before { background: #16786b; }
.driver-location-marker.is-selected::before { outline: 3px solid #e4b763; }
.driver-location-track-start { display: block; white-space: nowrap; border: 2px solid #fff; border-radius: 5px; padding: 3px 6px; background: #16786b; color: #fff; font-size: 11px; box-shadow: 0 2px 6px #0003; }
</style>
