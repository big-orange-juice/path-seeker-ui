<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useElementSize, useFullscreen as useVideoFullscreen } from '@vueuse/core'
import { Focus, Languages, ListMusic, Maximize2, MessageCircle, MessageCircleQuestionMark, Minimize2, Minus, Navigation, Plus, Route, UserRound } from 'lucide-vue-next'
import { isTourLocale, TOUR_LANGUAGES, type TourLocale } from '@path-seeker/ts-shared'
import TourLanguageGate from '@/components/tour/TourLanguageGate.vue'
import PostcardComposer from '@/components/postcards/PostcardComposer.vue'
import TourMap from '@/components/tour/TourMap.vue'
import TourRoutePicker from '@/components/tour/TourRoutePicker.vue'
import TourStoryDrawer from '@/components/tour/TourStoryDrawer.vue'
import TourArrivalPrompt from '@/components/tour/TourArrivalPrompt.vue'
import TourPlaybackQueue from '@/components/tour/TourPlaybackQueue.vue'
import TourPlaybackDock from '@/components/tour/TourPlaybackDock.vue'
import { useTourJourney } from '@/composables/useTourJourney'
import { useDriverTour } from '@/composables/useDriverTour'
import { useFullscreen } from '@/composables/useFullscreen'
import { useMinimaxVoiceRecognition } from '@/composables/useMinimaxVoiceRecognition'
import VoiceWave from '@/components/shell/VoiceWave.vue'
import { useAskStore } from '@/stores/useAskStore'
import { useAuthStore } from '@/stores/useAuthStore'
import { useTranslationRoom } from '@/composables/useTranslationRoom'
import { tourMessages } from '@/utils/tourMessages'
import { resolveTourVoiceContext } from '@/utils/tourPlaybackContext'

const props = defineProps<{ museumId: string }>()
const route = useRoute()
const router = useRouter()
const journey = useTourJourney()
const videoFullscreen = useVideoFullscreen(journey.speech.videoElement, { autoExit: true })
const postcardOpen = shallowRef(false)
const fullscreen = useFullscreen()
const askStore = useAskStore()
const authStore = useAuthStore()
const translation = useTranslationRoom()
const voice = useMinimaxVoiceRecognition()
const tourMap = useTemplateRef<InstanceType<typeof TourMap>>('tourMap')
const drawerRef = useTemplateRef<HTMLElement>('drawerHost')
const dockRef = useTemplateRef<HTMLElement>('dockHost')
const { height: dockHeight } = useElementSize(() => dockRef.value?.firstElementChild as HTMLElement | null, { width: 0, height: 220 }, { box: 'border-box' })
const viewingJourney = shallowRef(false)
const mapFailed = shallowRef(false)
const following = shallowRef(false)
const routeVisible = shallowRef(true)
const voiceNotice = shallowRef('')
const seekNotice = shallowRef('')
const resumeNotice = shallowRef('')
const queueOpen = shallowRef(false)
const pageHidden = shallowRef(document.visibilityState === 'hidden')
let seekNoticeTimer: ReturnType<typeof setTimeout> | undefined
let resumeNoticeTimer: ReturnType<typeof setTimeout> | undefined
/** 打开抽屉前的焦点来源：关闭时把焦点还回去 */
let drawerReturnFocus: HTMLElement | null = null
let previousBodyOverflow = ''
const messages = computed(() => tourMessages(journey.locale.value))
const driver = useDriverTour(journey, translation, computed(() => askStore.open || askStore.voiceInputActive || askStore.isSseAudioBusy))
const playedSeconds = computed(() => driver.managed.value ? driver.playback.value.audible?.time ?? 0 : journey.speech.playedSeconds.value)
const durationSeconds = computed(() => driver.managed.value ? driver.playback.value.audible?.duration ?? 0 : journey.speech.currentItemDuration.value)
function togglePlayback() {
  if (driver.managed.value) driver.togglePlayback()
  else journey.togglePlayback()
}
async function enterVideoFullscreen() {
  if (!journey.speech.videoElement.value) return
  try {
    await videoFullscreen.enter()
  } catch {
    voiceNotice.value = messages.value.videoFullscreenUnavailable
  }
}
function openVoiceAsk() {
  if (journey.pending.value || !journey.currentStop.value) return
  journey.beginAskInterrupt()
  voiceNotice.value = ''
  setAskContext()
  askStore.openAsk()
  askStore.startVoiceInput()
  if (askStore.errorMessage) voiceNotice.value = askStore.errorMessage
}

const voiceHint = computed(() => askStore.voiceInputActive
  ? messages.value.voiceStop
  : askStore.voiceInputFinishing ? messages.value.voiceFinishing : messages.value.voiceHint)
const routes = computed(() => journey.catalog.value?.routes?.filter(item => item.locale === journey.locale.value) ?? [])
const detail = computed(() => viewingJourney.value ? journey.active.value : journey.preview.value)
const destinationName = computed(() => journey.catalog.value?.destinations?.[0]?.name || '后海')
const currentLanguage = computed(() => TOUR_LANGUAGES.find(language => language.value === journey.locale.value) ?? TOUR_LANGUAGES[0])
const errorText = computed(() => {
  const error = journey.error.value
  return error in messages.value ? messages.value[error as keyof typeof messages.value] : error
})
const speechError = computed(() => driver.managed.value ? driver.ended.value ? '' : driver.playback.value.error || driver.actionError.value
  : journey.speech.error.value === 'voiceMissing' ? messages.value.voiceMissing : journey.speech.error.value ? messages.value.playbackFailed : '')
const speechStatus = computed(() => driver.managed.value ? driver.playback.value.playing ? 'playing' : 'paused' : journey.speech.status.value)
const isPlaying = computed(() => speechStatus.value === 'playing')
const isPaused = computed(() => speechStatus.value === 'paused')
const canSeek = computed(() => !driver.managed.value && journey.speech.canSeek.value)
/** 底部条与抽屉共用的主按钮文案 */
const playLabel = computed(() => isPlaying.value ? messages.value.pause : isPaused.value ? messages.value.resume : messages.value.play)
const locationStatus = computed(() => {
  if (driver.managed.value) return driver.locationNotice.value
  // 权限被拒与"暂时没拿到定位"分开提示：前者要去改设置，后者只需等待，仍可手动选择站点
  if (journey.locationPermissionDenied.value) return messages.value.permissionDenied
  if (journey.locationError.value) return messages.value.locationFailed
  if (!journey.tracking.value) return messages.value.locationOff
  if (journey.approachUnknown.value) return messages.value.locationWeak
  return messages.value.locationReady
})
/** 当前节点是否有可播内容：没有则播放键置灰（方案 §4.1） */
const canPlayCurrent = computed(() => {
  if (driver.managed.value) return driver.available.value && !driver.playback.value.creating && !driver.playback.value.recovering
  const stop = journey.currentStop.value
  if (!stop) return false
  const hasChapter = (journey.narration.value?.chapters ?? [])
    .some(chapter => Boolean(chapter.text?.trim()) || Boolean(chapter.audioUrl))
  if (hasChapter || stop.video) return true
  if (journey.skipExtraAudio.value) return false
  return (stop.extraAudios ?? []).some(item => Boolean(item.url))
})
/** 当前正在播放的条目名：抽屉关闭时在底部信息行显示（方案 §4.1） */
const playingItemLabel = computed(() => driver.managed.value ? driver.playback.value.audible?.title || '' : journey.speech.currentItem.value?.title || '')
const visibleArrivalCandidates = computed(() => journey.arrivalCandidates.value.filter(candidate => !journey.playbackSequence.value.some(item => item.stopId === candidate.stop.id)))
/** 已经进入全局序列的景点不再显示旧的“进入该站”提示，避免用户重复操作。 */
const showArrivalPrompt = computed(() => {
  const count = visibleArrivalCandidates.value.length
  if (count > 1) return true
  return count === 1 && !journey.drawerOpen.value
})
const queuedCount = computed(() => journey.playbackSequence.value.filter(item => item.status === 'queued').length)
const roomAudioActive = computed(() => translation.speaking.value || (!translation.continuousAudio.value && translation.listening.value && !translation.muted.value))

// 识别结果写回输入框由 AskPanel 统一负责（它始终挂载且是草稿的视图），这里只管提示
watch(() => voice.error.value, (message) => {
  if (message) voiceNotice.value = message
})

/** 接近行为抑制：问一问浮层打开、语音识别中、页面后台时不自动打开/自动开播（方案 §7.5） */
watch(
  () => askStore.open || askStore.voiceInputActive || voice.listening.value || pageHidden.value || roomAudioActive.value,
  (suppressed) => journey.setApproachSuppressed(suppressed),
  { immediate: true, flush: 'sync' },
)

/** 恢复进行中的游览后直接进入行程视图 */
watch(() => journey.journeyRestored.value, (restored) => {
  if (restored) viewingJourney.value = true
})

/** 问答音频四类收尾：问答前在播就尽量自动恢复路线讲解（方案 §5.2） */
watch(() => askStore.askAudioSettle, (settle) => {
  if (!settle || !viewingJourney.value || askStore.voiceInputActive || roomAudioActive.value) return
  const result = journey.endAskInterrupt()
  if (result === 'blocked-paused') showResumeNotice()
})

// 纯文字问答没有问答音频可等：浮层关闭时同样尝试恢复路线讲解
watch(() => askStore.open, (open) => {
  if (open || !viewingJourney.value || roomAudioActive.value) return
  const result = journey.endAskInterrupt()
  if (result === 'blocked-paused') showResumeNotice()
})

// 服务端回退音色时提示一次（方案 §6.3 验收：客户端比对回传音色）
watch(() => askStore.askVoiceFellBack, (fellBack) => {
  if (fellBack) voiceNotice.value = messages.value.voiceFellBack
})

/** 切后台只保存断点，回到前台尽量自动恢复（方案 §5.4） */
function handleVisibility() {
  pageHidden.value = document.visibilityState === 'hidden'
  driver.visibility(!pageHidden.value)
  if (driver.managed.value) return
  if (pageHidden.value) {
    journey.handleVisibilityHidden()
    return
  }
  const allowResume = viewingJourney.value && !roomAudioActive.value && !askStore.voiceInputActive && !askStore.isSseAudioBusy
  const result = journey.handleVisibilityVisible(allowResume)
  if (result === 'blocked-paused') showResumeNotice()
}

function showSeekNotice(text: string) {
  seekNotice.value = text
  clearTimeout(seekNoticeTimer)
  seekNoticeTimer = setTimeout(() => { seekNotice.value = '' }, 2400)
}

function showResumeNotice() {
  resumeNotice.value = messages.value.autoplayBlocked
  clearTimeout(resumeNoticeTimer)
  resumeNoticeTimer = setTimeout(() => { resumeNotice.value = '' }, 6000)
}

function formatSeconds(value: number) {
  const total = Math.max(0, Math.floor(value))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

async function load() {
  await journey.load(props.museumId, typeof route.query.routeId === 'string' ? route.query.routeId : '')
}

async function selectLanguage(locale: TourLocale) {
  journey.rememberLanguage(locale)
  await router.replace({ query: { ...route.query, routeId: undefined, lang: locale } })
  await load()
}

function changeLanguage(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  if (isTourLocale(value)) void selectLanguage(value)
}

function openTranslationRoom() {
  translation.prepareEntry(journey.locale.value, route.fullPath)
  void router.push('/translation-room')
}

async function selectRoute(id: string) {
  await journey.selectRoute(id)
  await router.replace({ query: { ...route.query, routeId: id } })
}

async function start() {
  if (await journey.start()) viewingJourney.value = true
}

function selectStop(id: string) {
  if (!viewingJourney.value || journey.pending.value) return
  const index = journey.stops.value.findIndex(stop => stop.id === id)
  if (index < 0) return
  journey.openContentDrawer(index, 'map-selection')
  void journey.selectStop(index)
}

function openDrawerFromDock() {
  queueOpen.value = false
  if (journey.drawerOpen.value) {
    journey.closeContentDrawer()
    return
  }
  drawerReturnFocus = (dockRef.value?.querySelector('.dock-story') as HTMLElement | null) ?? null
  journey.toggleContentDrawer()
}

function closeDrawer() {
  journey.closeContentDrawer()
}

function toggleQueue() {
  queueOpen.value = !queueOpen.value
  if (queueOpen.value) journey.closeContentDrawer()
}

function playQueuedStop(stopId: string) {
  queueOpen.value = false
  void journey.playQueuedStop(stopId)
}

/** 移动端返回键 / 浏览器后退：先关抽屉而不是直接离开行程（方案 §3.2） */
let drawerHistoryPushed = false
function pushDrawerHistory() {
  if (drawerHistoryPushed) return
  try {
    window.history.pushState({ tourDrawer: true }, '')
    drawerHistoryPushed = true
  } catch {
    drawerHistoryPushed = false
  }
}
function releaseDrawerHistory() {
  if (!drawerHistoryPushed) return
  drawerHistoryPushed = false
  try { window.history.back() } catch { /* 忽略：历史不可用时只关抽屉 */ }
}
function handlePopState() {
  if (!journey.drawerOpen.value) return
  // 由返回键消费掉这一条历史，不要再触发一次 history.back()
  drawerHistoryPushed = false
  closeDrawer()
}

/** 抽屉主按钮：展示的节点就是播放节点时切换播放，否则按正式切站进入该节点 */
function drawerPlay() {
  if (driver.managed.value) { togglePlayback(); return }
  if (journey.drawerMatchesPlaying.value) journey.togglePlayback()
  else if (journey.drawerIndex.value >= 0) void journey.selectStop(journey.drawerIndex.value)
}

function seek(deltaSeconds: number) {
  if (driver.managed.value) return
  const result = journey.seekBy(deltaSeconds)
  if (result.moved) return
  if (result.reason === 'at-start') showSeekNotice(messages.value.seekAtStart)
  else if (result.reason === 'at-end') showSeekNotice(messages.value.seekAtEnd)
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && queueOpen.value) {
    event.preventDefault()
    queueOpen.value = false
    return
  }
  if (event.key !== 'Escape' || !journey.drawerOpen.value) return
  event.preventDefault()
  closeDrawer()
}

/** 抽屉打开时锁定背景滚动，关闭时恢复并把焦点还给入口（方案 §3.2） */
watch(() => journey.drawerOpen.value, (open) => {
  if (open) {
    previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    pushDrawerHistory()
    void nextTickFocusDrawer()
    return
  }
  releaseDrawerHistory()
  document.body.style.overflow = previousBodyOverflow
  const target = drawerReturnFocus ?? (dockRef.value?.querySelector('.dock-story') as HTMLElement | null)
  drawerReturnFocus = null
  target?.focus?.()
})

async function nextTickFocusDrawer() {
  await Promise.resolve()
  const closeButton = drawerRef.value?.querySelector('header button') as HTMLElement | null
  closeButton?.focus?.()
}

function ask() {
  journey.beginAskInterrupt()
  if (!journey.active.value?.route || !journey.currentStop.value) return
  openAskWithContext()
}

/**
 * 问答上下文（方案 §6）：导游音色按"当前节点当前导游 > 路线第一个节点讲解导游"回落。
 * 用户手动选择的音色由 askStore 在发送时优先，这里只负责把导游上下文带过去。
 */
function setAskContext() {
  const route = journey.active.value?.route
  const stop = journey.currentStop.value
  if (!route || !stop) return
  const guideVoice = resolveTourVoiceContext(journey.narration.value, journey.stops.value[0]?.guideNarrations?.find(item => item.locale === journey.locale.value) ?? null)
  askStore.setStageContext({
    locale: journey.locale.value,
    routeId: route.id,
    stageId: stop.id,
    routeTitle: route.title || '',
    stageTitle: stop.name || '',
    guideId: guideVoice.guideId,
    guideVoiceId: guideVoice.voiceId,
    playingChapterId: journey.speech.currentItem.value?.chapterId ?? null,
    playingTimeSeconds: Math.max(0, Math.round(journey.speech.playedSeconds.value)),
  })
}

function openAskWithContext() {
  setAskContext()
  askStore.openAsk()
}

/** 当前讲解导游音色 → 路线第一个节点讲解导游音色 → null（交给 askStore / 服务端兜底） */

/** 近站讲解开关：关掉定位时同步退出跟随，避免镜头停在最后一次定位上 */
function toggleTracking() {
  if (translation.room.value && !translation.room.value.isHost) { driver.toggleFollowing(); return }
  if (journey.tracking.value) {
    journey.setAutoPlayEnabled(false)
    journey.stopTracking()
    if (following.value) following.value = tourMap.value?.setFollowing(false) ?? false
    return
  }
  journey.startTracking()
  journey.setAutoPlayEnabled(true)
  following.value = tourMap.value?.setFollowing(true) ?? false
}

function toggleFollow() {
  following.value = tourMap.value?.setFollowing(!following.value) ?? false
}

function toggleRoute() {
  routeVisible.value = !routeVisible.value
}

async function end() {
  askStore.cancelVoiceInput()
  voice.abort()
  if (await journey.end()) { viewingJourney.value = false; queueOpen.value = false; journey.closeContentDrawer() }
}

function back() {
  askStore.cancelVoiceInput()
  voice.abort()
  if (viewingJourney.value) { viewingJourney.value = false; queueOpen.value = false; journey.closeContentDrawer() }
  else void router.push('/shell/me')
}

onMounted(() => {
  journey.restoreLanguage(route.query.lang)
  document.addEventListener('keydown', handleKeydown)
  document.addEventListener('visibilitychange', handleVisibility)
  window.addEventListener('popstate', handlePopState)
  if (journey.languageReady.value) void load()
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleKeydown)
  document.removeEventListener('visibilitychange', handleVisibility)
  window.removeEventListener('popstate', handlePopState)
  document.body.style.overflow = previousBodyOverflow
  clearTimeout(seekNoticeTimer)
  clearTimeout(resumeNoticeTimer)
})
</script>

<template>
  <main class="tour-experience" :class="{ 'is-journey': viewingJourney }" :lang="journey.locale.value" :style="{ '--tour-dock-height': `${dockHeight}px` }">
    <TourMap ref="tourMap" :catalog="journey.catalog.value" :detail="detail" :current-stop-id="viewingJourney ? journey.currentStop.value?.id || null : null" :journey="viewingJourney" :location="driver.managed.value ? driver.location.value : journey.tracking.value ? journey.location.value : null" :location-label="driver.managed.value ? '车夫位置' : messages.currentLocation" :show-route="routeVisible" @select="selectStop" @error="mapFailed = true" />
    <header class="tour-header" :class="{ preview: !viewingJourney, journey: viewingJourney }">
      <template v-if="viewingJourney">
        <button type="button" @click="back">{{ messages.back }}</button>
        <strong>{{ detail?.route?.title || messages.routes }}</strong>
        <button v-if="fullscreen.isSupported.value" type="button" class="tour-fullscreen" :aria-label="fullscreen.isFullscreen.value ? messages.exitFullscreen : messages.enterFullscreen" :title="fullscreen.isFullscreen.value ? messages.exitFullscreen : messages.enterFullscreen" @click="fullscreen.toggle"><Minimize2 v-if="fullscreen.isFullscreen.value" :size="16" aria-hidden="true" /><Maximize2 v-else :size="16" aria-hidden="true" /></button>
        <button type="button" :disabled="journey.pending.value" @click="end">{{ messages.end }}</button>
      </template>
      <template v-else>
        <div class="tour-area-name"><strong>{{ destinationName }}</strong><small>HOUHAI</small></div>
        <button v-if="fullscreen.isSupported.value" type="button" class="tour-fullscreen" :aria-label="fullscreen.isFullscreen.value ? messages.exitFullscreen : messages.enterFullscreen" :title="fullscreen.isFullscreen.value ? messages.exitFullscreen : messages.enterFullscreen" @click="fullscreen.toggle"><Minimize2 v-if="fullscreen.isFullscreen.value" :size="16" aria-hidden="true" /><Maximize2 v-else :size="16" aria-hidden="true" /></button>
        <label class="tour-language"><Languages :size="17" aria-hidden="true" /><span>{{ currentLanguage.label }}</span><select :value="journey.locale.value" :disabled="journey.pending.value" :aria-label="messages.changeLanguage" @change="changeLanguage"><option v-for="language in TOUR_LANGUAGES" :key="language.value" :value="language.value">{{ language.label }}</option></select></label>
      </template>
      <button type="button" class="tour-account" aria-label="我的" @click="router.push('/shell/me')"><UserRound :size="16" aria-hidden="true" /><span>我的</span></button>
    </header>
    <div v-if="errorText || mapFailed || journey.locationError.value || speechError || voiceNotice || journey.speech.blocked.value || journey.speech.skippedExtraAudio.value || journey.approachUnknown.value || seekNotice || resumeNotice" class="tour-notices" role="status">
      <p v-if="errorText">{{ errorText }} <button type="button" :disabled="journey.pending.value" @click="load">{{ messages.retry }}</button></p>
      <p v-if="mapFailed">{{ messages.noMap }}</p>
      <p v-if="journey.locationPermissionDenied.value">{{ messages.permissionDenied }}</p>
      <p v-else-if="journey.locationError.value">{{ messages.locationFailed }}</p>
      <p v-if="speechError">{{ speechError }} <button type="button" :disabled="journey.pending.value || driver.playback.value.recovering || driver.playback.value.creating" @click="driver.managed.value ? driver.reconnect() : journey.replayCurrentStop()">{{ driver.managed.value ? '重新连接' : messages.retry }}</button><button type="button" @click="journey.openContentDrawer(journey.currentIndex.value, 'manual')">{{ messages.content }}</button></p>
      <p v-if="driver.ended.value" role="status">{{ translation.displayNotice.value }}</p>
      <p v-if="journey.approachUnknown.value">{{ messages.locationUnknown }}</p>
      <p v-if="seekNotice">{{ seekNotice }}</p>
      <p v-if="resumeNotice">{{ resumeNotice }} <button type="button" :disabled="journey.pending.value" @click="journey.resumePlayback">{{ messages.continuePlayback }}</button></p>
      <p v-if="journey.speech.blocked.value">{{ messages.autoplayBlocked }} <button type="button" :disabled="journey.pending.value" @click="journey.resumePlayback">{{ messages.continuePlayback }}</button></p>
      <p v-if="journey.speech.skippedExtraAudio.value">{{ messages.extraAudioFailed }}{{ journey.speech.skippedExtraAudio.value }} <button type="button" @click="journey.speech.dismissSkipped()">×</button></p>
      <p v-if="voiceNotice">{{ voiceNotice }}</p>
    </div>
    <TourRoutePicker v-if="!viewingJourney" :routes="routes" :selected-id="journey.preview.value?.route?.id || null" :pending="journey.pending.value" :can-start="Boolean(journey.preview.value?.stops?.length)" :messages="messages" @select="selectRoute" @start="start" />
    <button v-if="!viewingJourney && journey.active.value" class="tour-return" type="button" @click="viewingJourney = true">{{ journey.active.value.route?.title }} · {{ messages.resume }}</button>
    <template v-if="viewingJourney && journey.currentStop.value">
      <TourArrivalPrompt v-if="showArrivalPrompt && !queueOpen && !askStore.open" :candidates="visibleArrivalCandidates" :pending="journey.pending.value" :messages="messages" :playing-stop-name="journey.currentStop.value?.name || null" @accept="journey.acceptArrival" @dismiss="journey.dismissArrival" />
      <div class="tour-tools-space">
        <nav class="tour-tools" :aria-label="messages.routeTools">
          <button type="button" :aria-label="messages.content" :title="messages.content" @click="openDrawerFromDock"><ListMusic :size="17" /></button>
          <button type="button" :aria-label="messages.queueTitle" :title="messages.queueTitle" @click="toggleQueue"><span>{{ queuedCount }}</span></button>
          <button type="button" :class="{ active: routeVisible }" :aria-pressed="routeVisible" :aria-label="routeVisible ? messages.hideRoute : messages.showRoute" :title="routeVisible ? messages.hideRoute : messages.showRoute" @click="toggleRoute"><Route :size="16" /></button>
          <span class="toolbar-divider" aria-hidden="true" />
          <button type="button" :aria-label="messages.zoomOut" :title="messages.zoomOut" @click="tourMap?.zoomBy(-1)"><Minus :size="16" /></button>
          <button type="button" :aria-label="messages.overview" :title="messages.overview" @click="tourMap?.overview()"><Focus :size="16" /></button>
          <button type="button" :class="{ active: following }" :aria-pressed="following" :disabled="!journey.tracking.value && !driver.location.value" :aria-label="following ? messages.unfollow : messages.follow" :title="following ? messages.unfollow : messages.follow" @click="toggleFollow"><Navigation :size="16" /></button>
          <button type="button" :aria-label="messages.zoomIn" :title="messages.zoomIn" @click="tourMap?.zoomBy(1)"><Plus :size="16" /></button>
          <span class="toolbar-divider" aria-hidden="true" />
          <button type="button" class="toolbar-ask" :aria-label="messages.ask" :title="messages.ask" @click="ask"><MessageCircle :size="18" /></button>
        </nav>
      </div>
      <Transition name="story-drawer">
        <div v-if="journey.drawerOpen.value && journey.drawerStop.value" ref="drawerHost" class="tour-drawer-host" @pointerdown="journey.markDrawerInteraction()" @scroll.passive="journey.markDrawerInteraction()">
          <TourStoryDrawer
            :key="journey.drawerStop.value.id"
            :stop="journey.drawerStop.value"
            :stops="journey.stops.value"
            :narration="journey.drawerNarration.value"
            :narrations="journey.drawerNarrations.value"
            :playing="isPlaying"
            :paused="isPaused"
            :pending="journey.pending.value"
            :messages="messages"
            :blocked="journey.speech.blocked.value"
            :restore-approximate="journey.speech.restorePrecision.value === 'approximate'"
            :playing-label="playingItemLabel"
            :matches-playing="journey.drawerMatchesPlaying.value"
            :playing-stop-name="journey.currentStop.value?.name || null"
            :browsing="journey.browsing.value"
            :can-seek="canSeek && journey.drawerMatchesPlaying.value"
            :played-seconds="playedSeconds"
            :duration-seconds="durationSeconds"
            :driver-managed="driver.managed.value"
            @close="closeDrawer"
            @play="drawerPlay"
            @keep-playing="journey.openContentDrawer(journey.currentIndex.value, 'manual')"
            @replay="journey.replayCurrentStop"
            @seek="seek"
            @select="journey.selectStop"
            @guide="journey.selectGuide"
            @play-video="journey.playStopVideo"
            @content-lock="journey.setContentAutoSwitchLocked"
            @postcard="postcardOpen = true; driver.managed.value ? driver.pause() : journey.speech.pause()"
          />
        </div>
      </Transition>
      <div ref="dockHost">
        <TourPlaybackDock
          :title="journey.currentStop.value.name || ''"
          :item-title="playingItemLabel"
          :stop-index="journey.currentIndex.value"
          :stop-count="journey.stops.value.length"
          :playing="isPlaying"
          :play-label="playLabel"
          :can-play="canPlayCurrent"
          :can-seek="canSeek"
          :can-previous="!driver.managed.value && journey.canGoPrevious.value"
          :can-next="!driver.managed.value && journey.canGoNext.value"
          :pending="journey.pending.value"
          :played-seconds="playedSeconds"
          :duration-seconds="durationSeconds"
          :queued-count="queuedCount"
          :queue-open="queueOpen"
          :tracking="driver.managed.value ? translation.following.value && !driver.ended.value : journey.tracking.value"
          :driver-room="Boolean(translation.room.value && !translation.room.value.isHost)"
          :driver-managed="driver.managed.value"
          :follow-status="driver.status.value"
          :reconnecting="driver.playback.value.recovering || driver.playback.value.creating"
          :can-reconnect="!driver.ended.value && !isPlaying"
          :location-status="locationStatus"
          :has-room="Boolean(translation.room.value)"
          :messages="messages"
          @play="togglePlayback"
          @reconnect="driver.reconnect"
          @previous="journey.previousStop"
          @next="journey.nextStop"
          @seek="seek"
          @seek-to="seconds => seek(seconds - journey.speech.playedSeconds.value)"
          @content="openDrawerFromDock"
          @queue="toggleQueue"
          @tracking="toggleTracking"
          @room="openTranslationRoom"
        />
      </div>
      <Transition name="queue-panel">
        <div v-if="queueOpen" class="tour-queue-layer" @click.self="queueOpen = false">
          <TourPlaybackQueue
            :sequence="journey.playbackSequence.value"
            :stops="journey.stops.value"
            :messages="messages"
            :auto-play-enabled="journey.autoPlayEnabled.value"
            :content-auto-switch-locked="journey.contentAutoSwitchLocked.value"
            :pending="journey.pending.value || driver.managed.value"
            @close="queueOpen = false"
            @toggle-auto-play="journey.setAutoPlayEnabled"
            @toggle-content-lock="journey.setContentAutoSwitchLocked"
            @play="playQueuedStop"
            @skip="journey.skipQueuedStop"
          />
        </div>
      </Transition>
      <div class="tour-voice">
        <button
          type="button"
          class="tour-voice-button"
          :class="{ 'is-listening': voice.audioActive.value }"
          :aria-label="voiceHint"
          :title="voiceHint"
          :aria-pressed="askStore.voiceInputActive"
          :disabled="journey.pending.value || voice.busy.value || askStore.voiceInputFinishing"
          @click="openVoiceAsk"
        >
          <VoiceWave v-if="voice.audioActive.value" :level="voice.audioLevel?.value" />
          <MessageCircleQuestionMark v-else :size="25" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <p class="tour-voice-hint" :class="{ 'is-active': askStore.voiceInputActive || voice.error.value }" role="status">
          {{ voiceHint }}
        </p>
      </div>
    </template>
    <TourLanguageGate v-if="!journey.languageReady.value" :title="messages.chooseLanguage" @select="selectLanguage" />
    <section v-show="journey.speech.currentItem.value?.mediaKind === 'video' && speechStatus !== 'idle'" class="tour-sequence-video" :aria-label="messages.video">
      <header>
        <strong>{{ playingItemLabel }}</strong>
        <div class="tour-video-actions">
          <button v-if="videoFullscreen.isSupported.value" type="button" @click="enterVideoFullscreen"><Maximize2 :size="16" aria-hidden="true" />{{ messages.videoFullscreen }}</button>
          <button type="button" @click="journey.speech.skipInterlude()">{{ messages.skipVideo }}</button>
        </div>
      </header>
      <div id="tour-sequence-video" />
      <button v-if="isPaused && !driver.managed.value" type="button" @click="journey.resumePlayback">{{ messages.continuePlayback }}</button>
    </section>
    <PostcardComposer v-if="postcardOpen && journey.drawerStop.value?.experience?.enabled" :key="journey.drawerStop.value.id" :experience="journey.drawerStop.value.experience" :visit-id="journey.visit.value?.visitId || null" :title="journey.drawerStop.value.name || ''" @close="postcardOpen = false" />
  </main>
</template>

<style scoped>
.tour-video-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;max-width:100%}.tour-video-actions button{display:flex;align-items:center;justify-content:center;gap:6px;min-height:44px;padding:6px 10px;border:1px solid var(--tour-line);border-radius:8px;background:var(--tour-selected);font:inherit;font-size:12px}.tour-sequence-video header{flex-wrap:wrap}.tour-sequence-video header strong{flex:1 1 100px;min-width:0;overflow-wrap:anywhere}.tour-sequence-video :deep(video:fullscreen){width:100%;height:100%;max-height:none;object-fit:contain;background:#000}.tour-sequence-video :deep(video:-webkit-full-screen){width:100%;height:100%;max-height:none;object-fit:contain;background:#000}
.tour-sequence-video{position:absolute;z-index:75;left:50%;top:50%;transform:translate(-50%,-50%);width:min(640px,calc(100% - 24px));background:var(--tour-paper-strong,#fffef8);border:1px solid var(--tour-line,#cbdacf);border-radius:12px;padding:16px;box-shadow:0 20px 60px #183e4355}.tour-sequence-video header{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:12px}.tour-sequence-video button{min-height:40px;color:var(--tour-lake,#246859)}.tour-sequence-video :deep(video){display:block;width:100%;max-height:60dvh}
.tour-experience{--tour-lake:#183e43;--tour-ink:#2b4039;--tour-muted:#7b8a80;--tour-paper:#f8faf9;--tour-paper-strong:#f8faf9f5;--tour-paper-fade:#f8faf9db;--tour-selected:#edf5ef;--tour-line:#d4e0d9;--tour-display:"Noto Serif SC","Songti SC","STSong","SimSun",serif;position:fixed;inset:0;z-index:30;overflow:hidden;background:var(--tour-paper);color:var(--tour-ink)}
.tour-header{position:absolute;left:0;right:0;top:0;z-index:8;display:flex;align-items:center;gap:16px;min-height:58px;padding:0 28px;border-bottom:1px solid #dbe5df;background:var(--tour-paper);color:var(--tour-lake)}.tour-header.journey{left:12px;right:12px;top:max(12px,env(safe-area-inset-top));min-height:44px;padding:12px;border:0;border-radius:10px;background:#f8faf9f2;box-shadow:0 3px 14px #183e4315}.tour-header strong{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px}.tour-header button{border:0;background:transparent;color:var(--tour-lake);font-size:12px}.tour-header .tour-fullscreen{display:grid;place-items:center;flex:0 0 34px;width:34px;height:34px;padding:0;border:1px solid var(--tour-line);border-radius:9px;background:#fff}.tour-area-name{display:flex;align-items:baseline;gap:10px}.tour-area-name strong{font:600 17px var(--tour-display);letter-spacing:3px}.tour-area-name small{color:#78917e;font:9px/1 sans-serif;letter-spacing:2px}.tour-language{display:flex;align-items:center;gap:7px;color:var(--tour-lake);font-size:12px}.tour-language select{border:0;background:transparent;color:var(--tour-lake);font-size:12px;outline:none}.tour-notices{position:absolute;top:76px;left:12px;right:12px;z-index:4;pointer-events:none}.tour-notices p{width:fit-content;margin:4px 0;padding:8px 12px;border-radius:8px;background:#f8faf9ed;box-shadow:0 3px 14px #183e4310;font-size:12px;pointer-events:auto}.tour-notices button{margin-left:10px;text-decoration:underline}
.tour-tools-space{position:absolute;top:calc(max(12px,env(safe-area-inset-top)) + 92px);bottom:calc(max(16px,env(safe-area-inset-bottom)) + var(--tour-dock-height,220px) + 12px);left:12px;z-index:5;display:flex;align-items:center;width:52px;pointer-events:none}
.tour-tools{display:flex;flex-direction:column;align-items:center;gap:3px;width:52px;max-height:100%;padding:4px;border:1px solid #dbe5df;border-radius:15px;background:#fffffff2;box-shadow:0 7px 25px #183e4330;backdrop-filter:blur(12px);overflow-y:auto;overscroll-behavior:contain;pointer-events:auto;box-sizing:border-box}.tour-tools button{display:flex;flex-shrink:0;align-items:center;justify-content:center;width:42px;height:38px;padding:0;border:0;border-radius:10px;background:transparent;color:#263f55}.tour-tools button:hover,.tour-tools button.active{background:#e4f0ea}.tour-tools button:focus-visible{outline:2px solid #263f55;outline-offset:-2px}.toolbar-divider{flex-shrink:0;width:28px;height:1px;margin:2px 0;background:#dbe5df}.toolbar-ask{height:43px!important}
@media(max-height:600px){.tour-tools-space{top:calc(max(12px,env(safe-area-inset-top)) + 64px)}}
.tour-experience.is-journey .tour-notices{top:116px}
.tour-return{position:absolute;top:74px;right:12px;z-index:4;max-width:75%;padding:12px;border:1px solid #dbe5df;border-radius:8px;background:#f8faf9ed;color:var(--tour-lake);font-size:12px;box-shadow:0 3px 12px #183e4315}
.tour-header .tour-account{display:flex;align-items:center;justify-content:center;flex-shrink:0;gap:5px;min-height:34px;padding:6px 8px;border:1px solid var(--tour-line);border-radius:9px;background:#fff;white-space:nowrap}
.tour-header .tour-account:focus-visible{outline:2px solid var(--tour-lake);outline-offset:2px}
.tour-drawer-host{position:absolute;inset:0;z-index:6;pointer-events:none}
.tour-drawer-host>*{pointer-events:auto}
.story-drawer-enter-active,.story-drawer-leave-active{transition:transform .22s ease,opacity .22s ease}
.story-drawer-enter-from,.story-drawer-leave-to{opacity:0;transform:translateX(24px)}
.story-drawer-enter-to,.story-drawer-leave-from{opacity:1;transform:translateX(0)}
.queue-panel-enter-active,.queue-panel-leave-active{transition:opacity .18s ease,transform .18s ease}.queue-panel-enter-from,.queue-panel-leave-to{opacity:0;transform:translateY(8px)}
@media(prefers-reduced-motion:reduce){.story-drawer-enter-active,.story-drawer-leave-active,.queue-panel-enter-active,.queue-panel-leave-active{transition:none}}
@media(max-width:760px){.tour-header{min-height:56px;padding:0 16px;gap:10px}.tour-header.journey{left:8px;right:8px}.tour-area-name strong{font-size:16px}.tour-language{font-size:11px}.tour-language select{max-width:76px;font-size:11px}.tour-tools-space{left:10px}.tour-notices{top:70px}.tour-voice{left:auto;right:18px;bottom:calc(max(16px,env(safe-area-inset-bottom)) + var(--tour-dock-height,220px) + 16px);transform:none}.tour-voice-button{width:50px;height:50px}.tour-voice-hint{display:none}}
.tour-voice-button{touch-action:none;user-select:none}
.tour-voice-button:disabled{opacity:.5}
.tour-voice{position:absolute;left:510px;bottom:32px;z-index:9;display:flex;flex-direction:column;align-items:center;gap:6px;transform:translateX(-50%)}
.tour-voice-button{display:grid;place-items:center;width:62px;height:62px;padding:0;border:1px solid #dbe5df;border-radius:50%;background:linear-gradient(145deg,#285c5f,var(--tour-lake));color:#fff;box-shadow:0 0 0 5px #ffffffb8,0 10px 26px #183e4340;transition:transform .16s ease,box-shadow .16s ease,background .16s ease}
.tour-voice-button:active{transform:scale(.95)}
.tour-voice-button:focus-visible{outline:2px solid var(--tour-lake);outline-offset:3px}
.tour-voice-button.is-listening{background:#fff;color:var(--tour-lake);box-shadow:0 0 0 6px #183e431f,0 10px 26px #183e4340}
.tour-voice-hint{max-width:min(300px,80vw);margin:0;overflow:hidden;padding:3px 10px;border-radius:999px;background:#f8faf9e6;box-shadow:0 3px 12px #183e4315;color:#5d7a70;font-size:11px;text-overflow:ellipsis;white-space:nowrap;pointer-events:none}
.tour-voice-wave{display:flex;align-items:center;gap:3px;height:20px}
.tour-voice-wave i{display:block;width:3px;border-radius:2px;background:currentColor;animation:tour-voice-pulse 1s ease-in-out infinite}
.tour-voice-wave i:nth-child(1){height:8px}
.tour-voice-wave i:nth-child(2){height:18px;animation-delay:.15s}
.tour-voice-wave i:nth-child(3){height:11px;animation-delay:.3s}
@keyframes tour-voice-pulse{0%,100%{transform:scaleY(.5)}50%{transform:scaleY(1)}}
@media(prefers-reduced-motion:reduce){.tour-voice-wave i{animation:none}}
@media(max-width:760px){.tour-voice{left:auto;right:18px;bottom:calc(max(16px,env(safe-area-inset-bottom)) + var(--tour-dock-height,220px) + 16px);transform:none}}
@media(max-width:760px){.tour-voice-hint.is-active{position:absolute;right:0;bottom:calc(100% + 12px);display:block;width:max-content;max-width:min(280px,80vw)}}
.tour-queue-layer{position:absolute;inset:0;z-index:20;background:#183e432b;backdrop-filter:blur(3px)}
@media(min-width:761px){.tour-header.journey{left:20px;right:20px;border-radius:16px}.tour-tools-space{left:20px}.tour-voice{transform:none}.tour-voice-hint{max-width:200px}}
@media(max-height:600px){.tour-voice{display:none}.tour-tools{top:43%;gap:0}.tour-tools button{height:30px}}
</style>
