<script setup lang="ts">
import { computed, onDeactivated, shallowRef, useId, useTemplateRef } from 'vue';
import { X } from 'lucide-vue-next';
import Button from '@/components/shadcn/button/Button.vue';
import Input from '@/components/shadcn/input/Input.vue';
import Select from '@/components/shadcn/select/Select.vue';
import DriverLocationMap from '@/components/driver-locations/DriverLocationMap.vue';
import DriverLocationList from '@/components/driver-locations/DriverLocationList.vue';
import { useDriverLocations } from '@/composables/useDriverLocations';
import { useDriverLocationHistory } from '@/composables/useDriverLocationHistory';
import { driverStatusLabels } from '@/types/driver-location';

const { keyword, status, selectedId, selected, filtered, pending, error, updatedAt, refresh, getServerTime } = useDriverLocations();
const { points, pending: historyPending, error: historyError, refresh: refreshHistory } = useDriverLocationHistory(selected, getServerTime);
const focusRequest = shallowRef(0);
const inlineMap = useTemplateRef<InstanceType<typeof DriverLocationMap>>('inlineMap');
const expandedMap = useTemplateRef<InstanceType<typeof DriverLocationMap>>('expandedMap');
const mapDialog = useTemplateRef<HTMLDialogElement>('mapDialog');
const mapDialogTitleId = useId();
const mapExpanded = shallowRef(false);
const expandedViewport = shallowRef<ReturnType<InstanceType<typeof DriverLocationMap>['getViewport']>>();
const mapProps = computed(() => ({
  rows: filtered.value,
  selectedId: selectedId.value,
  focusRequest: focusRequest.value,
  history: points.value,
  historyPending: historyPending.value,
  historyError: historyError.value,
}));

function openMapDialog() {
  if (!mapDialog.value) return;
  expandedViewport.value = inlineMap.value?.getViewport();
  mapDialog.value.showModal();
  mapExpanded.value = true;
}

function closeMapDialog() {
  if (!mapExpanded.value) return;
  const viewport = expandedMap.value?.getViewport();
  if (viewport) inlineMap.value?.setViewport(viewport);
  mapExpanded.value = false;
  mapDialog.value?.close();
}

onDeactivated(closeMapDialog);

function selectRoom(roomId: string) {
  if (selectedId.value === roomId) void refreshHistory();
  selectedId.value = roomId;
  focusRequest.value += 1;
}

function showOverview() {
  selectedId.value = '';
  keyword.value = '';
  status.value = '';
  focusRequest.value += 1;
}

function refreshAll() {
  void refresh();
  void refreshHistory();
}
</script>

<template>
  <div class="admin-page-frame grid gap-4">
    <div class="warm-panel grid gap-3 rounded-lg border border-border/70 p-4 sm:grid-cols-[minmax(180px,1fr)_144px_auto_auto] sm:items-center">
      <Input v-model="keyword" aria-label="搜索车夫" placeholder="手机号 / 昵称 / 房间码" />
      <Select v-model="status" aria-label="定位状态"><option value="">全部状态</option><option v-for="(label, value) in driverStatusLabels" :key="value" :value="value">{{ label }}</option></Select>
      <Button variant="outline" :disabled="pending || historyPending" @click="refreshAll">刷新</Button>
      <span class="text-xs text-muted-foreground">{{ filtered.length }} 位 · {{ updatedAt ? `更新于 ${updatedAt}` : '等待更新' }}</span>
    </div>
    <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}{{ updatedAt ? '；当前显示上次获取的位置。' : '；尚未获取到车夫位置。' }}</p>
    <div class="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
      <DriverLocationList :rows="filtered" :selected-id="selectedId" :pending="pending" @select="selectRoom" />
      <DriverLocationMap ref="inlineMap" v-bind="mapProps" expandable class="min-h-[480px] rounded-lg border border-border/70" @expand="openMapDialog" @select="selectRoom" @overview="showOverview" @retry-history="refreshHistory" />
    </div>
    <dialog ref="mapDialog" :aria-labelledby="mapDialogTitleId" class="m-auto h-[92dvh] w-[96vw] max-h-none max-w-none overflow-hidden rounded-lg border border-border bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/65" @cancel.prevent="closeMapDialog">
      <div class="flex h-full flex-col">
        <header class="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1.5">
          <h2 :id="mapDialogTitleId" class="text-sm font-medium">车夫位置地图</h2>
          <Button size="icon" variant="ghost" class="size-8" aria-label="关闭地图弹窗" title="关闭地图弹窗" autofocus @click="closeMapDialog">
            <X class="size-4" aria-hidden="true" />
          </Button>
        </header>
        <DriverLocationMap v-if="mapExpanded" ref="expandedMap" v-bind="mapProps" :initial-viewport="expandedViewport" class="min-h-0 flex-1" @select="selectRoom" @overview="showOverview" @retry-history="refreshHistory" />
      </div>
    </dialog>
  </div>
</template>
