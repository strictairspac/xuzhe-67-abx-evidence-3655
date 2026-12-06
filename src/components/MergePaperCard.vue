<script setup lang="ts">
import { computed } from 'vue'
import type { PaperMerge, Role, StubRecord } from '../core/types'
import { rowTime } from '../core/workspace'
import { scoreRate } from '../domain/merge'

const props = defineProps<{ paper: PaperMerge; sameNameCount: number; role: Role }>()
const emit = defineEmits<{ approve: [paperId: string] }>()

const rate = computed(() => scoreRate(props.paper.adopted.correct, props.paper.adopted.valid))
const rows = computed(() => [...props.paper.stubs].sort(
  (a, b) => a.revision - b.revision || a.seq - b.seq || a.stubId.localeCompare(b.stubId),
))

function isAdopted(stubId: string) {
  return stubId === props.paper.adoptedStubId
}

function statusText(record: StubRecord): string {
  switch (record.status) {
    case 'listener-signed':
      return '听者已签字' + (record.signer ? `（${record.signer}）` : '')
    case 'teacher-corrected':
      return '老师已勘误' + (record.correctedBy ? `（${record.correctedBy}）` : '') + '，听者尚未补签'
    case 'listener-re-signed':
      return '听者已补签'
    default:
      return '状态待核'
  }
}
</script>

<template>
  <article class="merge-card" :class="{ 'is-approved': paper.status === 'approved' }"
    data-testid="merge-paper-card" :data-paper-id="paper.paperId">
    <header class="merge-card-head">
      <div class="merge-card-title">
        <h3>{{ paper.paperTitle }} <code class="merge-paper-id">{{ paper.paperId }}</code></h3>
        <p class="merge-listener">
          听者：<strong>{{ paper.listenerName }}</strong>
          <span v-if="sameNameCount > 1" class="merge-same-name" data-testid="same-name-separate">
            同名听者共有 {{ sameNameCount }} 张不同卷，本卡仅计卷号 {{ paper.paperId }}
          </span>
          <span class="merge-comparison">比较组：{{ paper.comparison }}</span>
        </p>
      </div>
      <StatusPill :tone="paper.status === 'approved' ? 'good' : 'warn'" data-testid="paper-status">
        {{ paper.status === 'approved' ? '已核定 · 采用数锁定' : '暂定成绩 · 待补签核定' }}
      </StatusPill>
    </header>

    <div class="merge-score" data-testid="provisional-score">
      <span class="merge-score-label">今晚报送 · 采用{{ paper.adopted.stubLabel }}（{{ paper.adopted.tabletLabel }}回传）</span>
      <strong class="merge-score-number" data-testid="adopted-score">{{ paper.adopted.correct }} / {{ paper.adopted.valid }} 对 · {{ rate }}%</strong>
      <small>修订 r{{ paper.adoptedRevision }} ·
        {{ paper.adopted.stub === 'face' ? '老师勘误后听者尚未补签，先按勘误数报暂定' : '听者签字底联计数' }}
      </small>
    </div>

    <div class="table-scroll merge-stub-table">
      <table aria-label="同一卷各联记录对照">
        <thead>
          <tr>
            <th scope="col">联别</th><th scope="col">录入平板</th><th scope="col">签署 / 勘误状态</th>
            <th scope="col">有效轮</th><th scope="col">答对</th><th scope="col">排除</th><th scope="col">判读口径</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="record in rows" :key="record.stubId" :class="{ 'is-adopted': isAdopted(record.stubId) }"
            :data-testid="isAdopted(record.stubId) ? 'adopted-stub-row' : 'other-stub-row'">
            <th scope="row">{{ record.stubLabel }} <small>r{{ record.revision }}</small></th>
            <td>{{ record.tabletLabel }}</td>
            <td>{{ statusText(record) }}</td>
            <td>{{ record.valid }}</td>
            <td><strong>{{ record.correct }}</strong></td>
            <td>{{ record.omitted }}</td>
            <td>
              <StatusPill v-if="isAdopted(record.stubId)" tone="good">✓ 采用此联</StatusPill>
              <StatusPill v-else tone="neutral">未采用 · 留档对照</StatusPill>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="merge-diff" data-testid="paper-diff">
      <h4>采用哪联 · 另一联差在哪</h4>
      <ul class="merge-diff-list">
        <li v-for="diff in paper.diffs" :key="diff.key" :class="{ 'diff-changed': diff.delta !== 0 }" data-testid="diff-line">
          {{ diff.text }}
        </li>
      </ul>
      <p class="merge-discrepancy" data-testid="discrepancy-text">{{ paper.discrepancy }}</p>
      <p class="merge-rationale">{{ paper.adoptionNote }}</p>
      <p v-if="paper.stale.length" class="merge-stale" data-testid="stale-notes">
        <span v-for="note in paper.stale" :key="note.stubId + note.at">⚠ {{ note.reason }}<br /></span>
      </p>
      <p v-if="paper.pendingStubId" class="merge-pending" data-testid="pending-revision">
        已收到更高修订的新联（{{ paper.pendingStubId }}），核定数不变，需复核员重新核定后才改用。
      </p>
    </div>

    <footer class="actions action-row merge-card-actions">
      <AppButton v-if="paper.status === 'provisional'" primary data-testid="approve-paper-button"
        :disabled="role !== 'reviewer'" @click="emit('approve', paper.paperId)">
        核定采用联（复核员）
      </AppButton>
      <small v-if="paper.status === 'provisional' && role !== 'reviewer'" class="merge-role-hint">
        请在右上角切换到「复核员」后核定；核定后乱序传来的旧记录仍用本数。
      </small>
      <small v-else-if="paper.status === 'approved'" class="merge-approved-meta" data-testid="approved-meta">
        核定于 {{ rowTime(paper.approvedAt ?? '') }} · {{ paper.approvedBy }}
      </small>
    </footer>
  </article>
</template>
