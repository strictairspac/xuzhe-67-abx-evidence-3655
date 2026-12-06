import type { Finding, Item, Parameters, Result } from '../core/types'
import { deduplicatePaperItems } from './merge'

type Counts = { valid: number; correct: number; omitted: number }
type Evidence = Counts & { group: string; raw: number; adjusted: number }

// Start at the first term of the short tail. Using logarithms avoids
// overflow when summing listener counts across a large classroom.
function upperTail(valid: number, correct: number): number {
  if (correct === 0) return 1
  if (correct * 2 <= valid) return 1 - upperTail(valid, valid - correct + 1)
  let logTerm = -valid * Math.LN2
  for (let index = 1; index <= valid - correct; index++) {
    logTerm += Math.log(valid - index + 1) - Math.log(index)
  }
  let multiplier = 1
  let relativeSum = 1
  for (let hits = correct; hits < valid; hits++) {
    multiplier *= (valid - hits) / (hits + 1)
    relativeSum += multiplier
  }
  return Math.min(1, Math.exp(logTerm + Math.log(relativeSum)))
}

function probability(value: number): string {
  if (value === 0) return '< 1e−300'
  return value < .0001 ? value.toExponential(2) : value.toFixed(5)
}

export function evaluate(items: Item[], p: Parameters): Result {
  const alpha = Number(p.alpha) / 100
  const minimum = Number(p.minimum)
  const adjust = p.method === 'Holm 逐步校正'
  const plot: Result['plot'] = { title: '各组检验概率与判断线', unit: '%', variant: 'bars', marks: [] }
  if (!(alpha > 0 && alpha <= 1 && Number.isInteger(minimum) && minimum >= 1)) {
    return { headline: '请复核判读参数', summary: '显著性门槛需在 0% 以上且不超过 100%，最低有效轮数须为正整数。', metrics: [], findings: [], plot }
  }

  const groups = new Map<string, Counts>()
  const issues: Finding[] = []
  // 同一卷（paperId）在判读时只算一份：合并台账正常只派生一条答卷，
  // 这里再兜底去重，防止乱序/重试留下的重复卷记录被合计两次。
  for (const item of deduplicatePaperItems(items)) {
    const group = String(item.values.comparison).trim()
    const valid = Number(item.values.valid)
    const correct = Number(item.values.correct)
    const omitted = Number(item.values.omitted)
    if (!group || ![valid, correct, omitted].every(value => Number.isSafeInteger(value) && value >= 0) || correct > valid) {
      issues.push({ id: item.id, title: item.name, value: '答卷需复核', detail: '轮数须为非负整数，答对数不能超过有效试次。', tone: 'warn' })
      continue
    }
    const current = groups.get(group) ?? { valid: 0, correct: 0, omitted: 0 }
    groups.set(group, {
      valid: current.valid + valid, correct: current.correct + correct, omitted: current.omitted + omitted,
    })
  }

  const eligible: Evidence[] = [...groups].filter(([, counts]) => counts.valid >= minimum).map(([group, counts]) => ({
    group, ...counts, raw: upperTail(counts.valid, counts.correct), adjusted: 1,
  })).sort((a, b) => a.raw - b.raw || a.group.localeCompare(b.group, 'zh-CN'))
  const short = [...groups].filter(([, counts]) => counts.valid < minimum)
  let monotone = 0
  let detected = 0
  const findings: Finding[] = eligible.map((group, index) => {
    monotone = Math.max(monotone, group.raw * (eligible.length - index))
    group.adjusted = adjust ? Math.min(1, monotone) : group.raw
    const positive = group.adjusted <= alpha
    if (positive) detected++
    const detail = `有效 ${group.valid} 轮，答对 ${group.correct} 轮，排除 ${group.omitted} 轮。原始 p = ${probability(group.raw)}${adjust ? `，校正 p = ${probability(group.adjusted)}` : ''}。`
    return {
      id: `group-${group.group}`, title: group.group, value: positive ? '有可辨证据' : '证据不足', detail, tone: positive ? 'good' : 'neutral',
    }
  })
  for (const [group, counts] of short) {
    findings.push({ id: `group-${group}`, title: group, value: '待补轮数', detail: `有效 ${counts.valid} 轮，尚差 ${minimum - counts.valid} 轮；另有 ${counts.omitted} 轮排除。`, tone: 'warn' })
  }

  const totals = [...groups.values()].reduce((sum, counts) => ({ valid: sum.valid + counts.valid, omitted: sum.omitted + counts.omitted }), { valid: 0, omitted: 0 })
  return {
    headline: eligible.length ? `${detected} 组有可辨证据` : groups.size ? '当前比较组需要补测' : '等待有效盲听答卷',
    summary: `按预设比较组合计答卷，假设各有效轮独立且随机猜测有 50% 答对率。${adjust ? '对符合轮数门槛的组一起做 Holm 校正。' : '本轮只作组内探索。'}`,
    metrics: [
      { label: '达到显著性门槛', value: `${detected} / ${eligible.length}`, detail: `门槛 ${Number(p.alpha)}%` },
      { label: '有效盲听轮', value: `${totals.valid} 轮`, detail: `另有 ${totals.omitted} 轮排除` },
      { label: '待补测组', value: `${short.length} 组`, detail: `${issues.length} 份答卷需复核` },
    ],
    findings: [...findings, ...issues],
    plot: { ...plot, marks: eligible.map(entry => ({ label: entry.group, value: entry.adjusted * 100, limit: alpha * 100 })) },
  }
}
