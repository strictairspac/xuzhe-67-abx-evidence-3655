<script setup lang="ts">
import { computed, ref } from 'vue'
import { useWorkspace, workspace } from '../store'
import { buildLateOldPacket, demoPackets, parseMergeInput } from '../domain/merge'
import type { MergeEventType } from '../core/types'
import { exportMergeReport } from '../core/exports'
import { rowTime } from '../core/workspace'
import MergePaperCard from './MergePaperCard.vue'

const app = useWorkspace()
const merge = computed(() => app.state.merge)
const role = computed(() => app.state.role)
const canMerge = computed(() => role.value === 'operator')

const rawJson = ref('')
const notice = ref<{ tone: 'ok' | 'err'; text: string } | null>(null)
const lastRequestId = ref('')
const lastInput = ref<unknown>(null)
const confirmReset = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

const papers = computed(() => [...merge.value.papers].sort((a, b) => {
  const conflictA = a.stubs.length > 1 ? 1 : 0
  const conflictB = b.stubs.length > 1 ? 1 : 0
  return conflictB - conflictA || a.paperId.localeCompare(b.paperId)
}))

const nameCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const paper of merge.value.papers) counts.set(paper.listenerName, (counts.get(paper.listenerName) ?? 0) + 1)
  return counts
})

const visibleEvents = computed(() => merge.value.events.slice(0, 14))

function submit(input: unknown, requestId?: string) {
  const view = workspace.mergeIncoming(input, requestId)
  notice.value = { tone: view.ok ? 'ok' : 'err', text: view.message }
  if (view.ok) {
    lastRequestId.value = view.requestId
    lastInput.value = input
  }
  return view
}

function loadDemo() {
  rawJson.value = JSON.stringify(demoPackets, null, 2)
  submit(demoPackets)
}

function mergePasted() {
  const parsed = parseMergeInput(rawJson.value)
  if (!parsed.packets.length) {
    notice.value = { tone: 'err', text: parsed.errors.join('；') }
    return
  }
  submit(rawJson.value)
}

function retryLast() {
  if (!lastRequestId.value || lastInput.value === null) {
    notice.value = { tone: 'err', text: '还没有可重试的合并请求；请先合并一次收卷包。' }
    return
  }
  submit(lastInput.value, lastRequestId.value)
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    rawJson.value = String(reader.result ?? '')
    submit(rawJson.value)
  }
  reader.onerror = () => { notice.value = { tone: 'err', text: '读取收卷文件失败，请重试。' } }
  reader.readAsText(file)
  input.value = ''
}

function sendLateOld() {
  submit(buildLateOldPacket(new Date().toISOString()))
}

function approve(paperId: string) {
  const error = workspace.approvePaper(paperId)
  notice.value = error
    ? { tone: 'err', text: error }
    : { tone: 'ok', text: '核定完成：采用联计数已锁定；此后乱序到达的旧记录仍使用核定数。' }
}

function downloadReport() {
  exportMergeReport(merge.value)
}

function resetDemo() {
  if (!confirmReset.value) {
    confirmReset.value = true
    notice.value = { tone: 'err', text: '再次点击「确认清空」将清除全部合并台账与派生卷记录（原始六条样例不受影响）。' }
    return
  }
  const error = workspace.resetMerge()
  confirmReset.value = false
  lastRequestId.value = ''
  lastInput.value = null
  notice.value = error
    ? { tone: 'err', text: error }
    : { tone: 'ok', text: '合并演练已重置，可以重新载入两台平板的收卷包。' }
}

function eventTone(type: MergeEventType): 'good' | 'warn' | 'neutral' {
  if (type === 'approve' || type === 'retry-replay') return 'good'
  if (type === 'stale-ignored' || type === 'revision-pending') return 'warn'
  return 'neutral'
}

function eventLabel(type: MergeEventType): string {
  switch (type) {
    case 'merge': return '合并'
    case 'retry-replay': return '重试幂等'
    case 'packet-duplicate': return '收卷包去重'
    case 'record-duplicate': return '联记录去重'
    case 'stale-ignored': return '旧记录拦截'
    case 'revision-pending': return '新修订挂起'
    case 'approve': return '核定'
  }
}
</script>

<template>
  <section class="panel merge-panel" data-testid="merge-panel" aria-labelledby="merge-heading">
    <div class="merge-head">
      <div class="merge-head-copy">
        <h2 id="merge-heading">离线收卷合并 · 回到听者试次归卷</h2>
        <p>
          两台平板离线收卷后在此并回同一页面：按<strong>卷号</strong>归并同一卷的多联记录，
          标清<strong>采用哪一联、另一联差在哪</strong>；同名听者的不同卷分开算，同一卷在判读时只算一份。
          核定后乱序传来的旧记录仍用核定数，合并失败重试也不重复计分。
        </p>
      </div>
      <div class="actions merge-toolbar">
        <AppButton primary data-testid="merge-demo-button" :disabled="!canMerge" @click="loadDemo">
          载入演练：甲·底联 10轮8对 ＋ 乙·面联 10轮9对
        </AppButton>
        <AppButton data-testid="merge-import-button" :disabled="!canMerge" @click="fileInput?.click()">
          导入收卷包 JSON
        </AppButton>
        <input ref="fileInput" type="file" accept="application/json,.json" hidden @change="onFileChange" />
        <AppButton data-testid="merge-retry-button" :disabled="!canMerge || !lastRequestId" @click="retryLast">
          重试上次合并
        </AppButton>
        <AppButton data-testid="late-old-button" :disabled="!canMerge || !papers.length" @click="sendLateOld">
          模拟核定后旧记录乱序到达
        </AppButton>
        <AppButton data-testid="merge-export-button" :disabled="role === 'reader' || !papers.length" @click="downloadReport">
          导出暂定成绩凭证
        </AppButton>
        <AppButton data-testid="merge-reset-button" :disabled="!canMerge" @click="resetDemo">
          {{ confirmReset ? '确认清空合并台账？' : '重置合并' }}
        </AppButton>
      </div>
      <p v-if="!canMerge" class="merge-role-hint">当前为{{ role === 'reviewer' ? '复核员' : '访客' }}身份：可查看合并结果与核定（复核员），合并导入请切换到「录入员」。</p>
    </div>

    <p v-if="notice" class="merge-notice" :class="notice.tone" role="status" data-testid="merge-notice">{{ notice.text }}</p>

    <details class="merge-json" data-testid="merge-json-details">
      <summary>粘贴 / 查看收卷包 JSON（支持收卷包数组或 {'{'} packets: [...] {'}'}）</summary>
      <textarea v-model="rawJson" rows="7" spellcheck="false"
        placeholder='例如：[{"packetId":"TAB-A", "origin":"平板甲", "records":[{"paperId":"...", "listenerName":"林照", "stub":"bottom", "valid":10, "correct":8}]}]' />
      <div class="actions action-row">
        <AppButton primary data-testid="merge-paste-button" :disabled="!canMerge" @click="mergePasted">合并粘贴的 JSON</AppButton>
      </div>
    </details>

    <div v-if="!papers.length" class="empty merge-empty" data-testid="merge-empty">
      尚未合并收卷包。点击「载入演练」即可复现今晚的焦点情形：同一张人声卷，平板甲照听者签过字的
      <strong>底联</strong>录得 <strong>10 轮 8 对</strong>；平板乙照老师勘误后尚未补签的
      <strong>面联</strong>录得 <strong>10 轮 9 对</strong>。
    </div>

    <div v-else class="merge-papers">
      <MergePaperCard v-for="paper in papers" :key="paper.paperId" :paper="paper"
        :same-name-count="nameCounts.get(paper.listenerName) ?? 1" :role="role" @approve="approve" />
    </div>

    <section v-if="merge.events.length" class="merge-events-panel">
      <h3>合并台账与防重事件（最近 {{ visibleEvents.length }} 条）</h3>
      <ol class="merge-events" data-testid="merge-event-log">
        <li v-for="(event, index) in visibleEvents" :key="event.at + '-' + index">
          <span class="merge-event-time">{{ rowTime(event.at) }}</span>
          <StatusPill :tone="eventTone(event.type)">{{ eventLabel(event.type) }}</StatusPill>
          <span class="merge-event-message">{{ event.message }}</span>
        </li>
      </ol>
    </section>
  </section>
</template>
