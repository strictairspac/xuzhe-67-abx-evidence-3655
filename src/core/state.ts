import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { readState, writeState } from './storage'
import { evaluate } from '../domain/analysis'
import { validateFields } from './validation'
import {
  applyMergeRequest,
  approvePaperLedger,
  emptyMergeState,
  normalizeMergeState,
  parseMergeInput,
  syncPaperItems,
} from '../domain/merge'
import type { MergeApplyResult } from '../domain/merge'
import type { Item, Parameters, Role, Snapshot, State } from './types'

export type MergeIncomingView = {
  ok: boolean
  message: string
  requestId: string
  repeated?: boolean
  result?: MergeApplyResult
}

function freshState(): State {
  return {
    items: structuredClone(seedRecords),
    runs: [],
    handoffs: [],
    role: 'operator',
    merge: emptyMergeState(),
  }
}

export function createWorkspace() {
  const stored = readState()
  let current: State = stored
    ? { ...stored, merge: normalizeMergeState(stored.merge) }
    : freshState()
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run: Snapshot = {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          scenario,
          parameters: { ...parameters },
          inputs: items.map(item => item.name + ' · ' + item.id),
          result: evaluate(items, parameters),
        }
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },
    /**
     * 合并离线收卷包。requestId 由调用方在「重试同一合并」时复用；
     * 首次调用可不传，由工作区生成。写入失败时 current 不变，重试安全。
     */
    mergeIncoming(input: unknown, requestId?: string): MergeIncomingView {
      if (current.role !== 'operator') {
        return { ok: false, message: '当前身份仅可查看原始记录；请切换到录入员合并离线收卷。', requestId: '' }
      }
      const { packets, errors } = parseMergeInput(input)
      if (!packets.length) {
        return { ok: false, message: errors.join('；') || '未识别到任何收卷记录。', requestId: '' }
      }
      const rid = requestId && requestId.trim() ? requestId.trim() : crypto.randomUUID()
      const { state: nextMerge, result } = applyMergeRequest(current.merge, packets, rid, new Date().toISOString())
      if (result.fatal) return { ok: false, message: result.fatal, requestId: rid, result }

      const items = syncPaperItems(current.items, nextMerge.papers)
      const storageError = commit({ ...current, merge: nextMerge, items })
      if (storageError) return { ok: false, message: storageError, requestId: rid, result }

      if (result.repeated) {
        return {
          ok: true, repeated: true, requestId: rid, result,
          message: `同一合并请求已处理过，重试沿用首次核定的合并结果，未重复计分（台账内 ${nextMerge.papers.length} 张卷）。`,
        }
      }
      const skipped = result.duplicatePacketIds.length
      const locked = result.stale.length
      const detail = [
        `本次受理 ${result.appliedPacketIds.length} 个收卷包`,
        `归并后 ${nextMerge.papers.length} 张卷，每张卷在判读记录中只占一份`,
        skipped ? `${skipped} 个重复收卷包已跳过` : '',
        locked ? `拦截 ${locked} 条核定后的乱序旧记录，仍用核定数` : '',
      ].filter(Boolean).join('；')
      return { ok: true, requestId: rid, result, message: `合并完成：${detail}。请在下方逐卷核对采用联与差异。` }
    },
    approvePaper(paperId: string): string {
      if (current.role !== 'reviewer') return '请切换到复核员后核定采用联。'
      const { state: nextMerge, error } = approvePaperLedger(current.merge, paperId, '复核员', new Date().toISOString())
      if (error) return error
      const items = syncPaperItems(current.items, nextMerge.papers)
      return commit({ ...current, merge: nextMerge, items })
    },
    resetMerge(): string {
      if (current.role !== 'operator') return '请切换到录入员后重置合并演练。'
      const merge = emptyMergeState()
      const items = current.items.filter(item => !item.id.startsWith('paper:'))
      return commit({ ...current, merge, items })
    },
  }
}

export const workspace = createWorkspace()
