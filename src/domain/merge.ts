import type {
  DiffLine,
  Item,
  MergeEvent,
  MergePacket,
  MergeState,
  PaperMerge,
  PaperStatus,
  StubRecord,
  StubStatus,
  StubKind,
} from '../core/types'

/**
 * 离线收卷合并领域规则（纯函数，不依赖 Vue / DOM，可直接被测试引用）：
 *
 * 1. 归并身份是「卷号 paperId」，不是听者姓名——同名听者的不同卷各自成卷、各自生成一份答卷。
 * 2. 同一卷的多联记录按 stubId 去重；合并后每张卷只同步一条 Item，判读时只算一份。
 * 3. 今晚暂定成绩采用修订更高的老师勘误「面联」（10 轮 9 对），听者签字「底联」（10 轮 8 对）
 *    作为签署基线完整留档，并逐字段标出差异（+1 对，勘误改判一轮）。
 * 4. 核定（approved）后，revision 不高于核定版本的旧记录即使乱序迟到，也只登记拦截事件，
 *    核定数不被覆盖；更高修订的新联挂起待重新核定。
 * 5. 合并请求带 requestId 幂等键：同一请求重试直接回放首次结果；收卷包 packetId 与联 stubId
 *    双重去重，任何失败重试 / 重复点击都不会重复计分。
 */

export const FOCAL_PAPER_ID = 'JUAN-RENSHENG-20261206-01'
export const SAME_NAME_PAPER_ID = 'JUAN-DIPIN-20261206-02'

const EVENT_LIMIT = 40

export function emptyMergeState(): MergeState {
  return { papers: [], packetIds: [], requests: [], events: [] }
}

/** 兼容旧版本浏览器存储：缺少 merge 切片或形状损坏时回到空台账。 */
export function normalizeMergeState(value: unknown): MergeState {
  if (!value || typeof value !== 'object') return emptyMergeState()
  const data = value as Partial<MergeState>
  return {
    papers: Array.isArray(data.papers) ? (data.papers as PaperMerge[]) : [],
    packetIds: Array.isArray(data.packetIds) ? data.packetIds.map(String) : [],
    requests: Array.isArray(data.requests) ? (data.requests as MergeState['requests']) : [],
    events: Array.isArray(data.events) ? (data.events as MergeEvent[]) : [],
  }
}

function capEvents(events: MergeEvent[]): MergeEvent[] {
  return events.slice(0, EVENT_LIMIT)
}

function shortId(id: string): string {
  return id.length > 13 ? id.slice(0, 8) : id
}

function makeEvent(at: string, requestId: string, type: MergeEvent['type'], message: string, paperId?: string): MergeEvent {
  return { at, requestId, type, message, paperId }
}

/** 稳定哈希：先递归排序对象键，再做 FNV-1a，用于幂等请求的内容校验。 */
export function stableHash(value: unknown): string {
  const seen = new WeakSet<object>()
  const normalize = (node: unknown): unknown => {
    if (node === null || typeof node !== 'object') return node
    if (seen.has(node as object)) return '<cycle>'
    seen.add(node as object)
    if (Array.isArray(node)) return node.map(normalize)
    const record = node as Record<string, unknown>
    return Object.keys(record)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = normalize(record[key])
        return acc
      }, {})
  }
  const text = JSON.stringify(normalize(value))
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0') + '-' + text.length
}

// ── 输入解析与校验 ─────────────────────────────────────────────────

const STUB_KIND_ALIASES: Record<string, StubKind> = {
  bottom: 'bottom', 底联: 'bottom', 存根: 'bottom', 存根联: 'bottom',
  face: 'face', 面联: 'face', 正联: 'face',
}

const STUB_STATUS_ALIASES: Record<string, StubStatus> = {
  'listener-signed': 'listener-signed',
  听者已签字: 'listener-signed',
  听者签字: 'listener-signed',
  已签署: 'listener-signed',
  'teacher-corrected': 'teacher-corrected',
  老师勘误: 'teacher-corrected',
  老师勘误后尚未补签: 'teacher-corrected',
  勘误待补签: 'teacher-corrected',
  'listener-re-signed': 'listener-re-signed',
  听者已补签: 'listener-re-signed',
  已补签: 'listener-re-signed',
}

function asInteger(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim())
    return Number.isSafeInteger(parsed) ? parsed : undefined
  }
  return undefined
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''
}

function normalizeStub(raw: unknown, index: number, packetId: string, errors: string[]): StubRecord | undefined {
  if (!raw || typeof raw !== 'object') {
    errors.push(`收卷包 ${packetId} 的第 ${index + 1} 条联记录不是对象。`)
    return undefined
  }
  const row = raw as Record<string, unknown>
  const paperId = asString(row.paperId ?? row.paper ?? row.juanId ?? row['卷号'])
  const listenerName = asString(row.listenerName ?? row.listener ?? row.listenerName_ ?? row['听者'])
  const comparison = asString(row.comparison ?? row.scheme ?? row.category ?? row['比较组'])
  if (!paperId) errors.push(`收卷包 ${packetId} 第 ${index + 1} 条记录缺少卷号 paperId。`)
  if (!listenerName) errors.push(`收卷包 ${packetId} 卷 ${paperId || index + 1} 缺少听者姓名。`)
  if (!comparison) errors.push(`收卷包 ${packetId} 卷 ${paperId || index + 1} 缺少预设比较组。`)

  const valid = asInteger(row.valid ?? row.rounds ?? row.validRounds ?? row['有效轮数'])
  const correct = asInteger(row.correct ?? row.right ?? row.correctRounds ?? row['答对'] ?? row['正确'])
  const omitted = asInteger(row.omitted ?? row.excluded ?? row.omittedRounds ?? row['排除轮数'])
  if (valid === undefined || valid < 0) errors.push(`卷 ${paperId || index + 1} 的有效轮数须为非负整数。`)
  if (correct === undefined || correct < 0) errors.push(`卷 ${paperId || index + 1} 的答对轮数须为非负整数。`)
  if (omitted === undefined || omitted < 0) errors.push(`卷 ${paperId || index + 1} 的排除轮数须为非负整数。`)
  if (valid !== undefined && correct !== undefined && correct > valid) {
    errors.push(`卷 ${paperId || index + 1} 的答对数 ${correct} 不能超过有效轮数 ${valid}。`)
  }
  if (errors.some(message => message.includes(paperId || `第 ${index + 1} 条`))) return undefined

  const rawStub = asString(row.stub ?? row.stubKind ?? row.copy ?? row['联别']) || 'bottom'
  const stub = STUB_KIND_ALIASES[rawStub.toLowerCase()] ?? STUB_KIND_ALIASES[rawStub] ?? 'bottom'
  const rawStatus = asString(row.status ?? row.signStatus ?? row['状态'])
  const status = STUB_STATUS_ALIASES[rawStatus]
    ?? (stub === 'face' && row.teacherCorrected ? 'teacher-corrected' : 'listener-signed')
  const revision = asInteger(row.revision ?? row.version ?? row.rev) ?? (stub === 'face' ? 2 : 1)
  const tabletId = asString(row.tabletId ?? row.deviceId ?? row.tablet) || 'UNKNOWN-TAB'
  const tabletLabel = asString(row.tabletLabel ?? row.deviceLabel) || tabletId
  const stubLabel = asString(row.stubLabel ?? row.copyLabel) || (stub === 'face' ? '面联' : '底联')
  const stubId = asString(row.stubId ?? row.id ?? row.recordId) || `${paperId}#${stub}#${tabletId}`

  return {
    stubId,
    paperId,
    paperTitle: asString(row.paperTitle ?? row.title ?? row['卷名']) || paperId,
    listenerName,
    comparison,
    tabletId,
    tabletLabel,
    stub,
    stubLabel,
    valid: valid as number,
    correct: correct as number,
    omitted: omitted as number,
    revision: revision >= 1 ? revision : 1,
    status,
    signed: typeof row.signed === 'boolean' ? row.signed : status !== 'teacher-corrected',
    signer: asString(row.signer ?? row.listenerSigner) || undefined,
    correctedBy: asString(row.correctedBy ?? row.teacher ?? row.corrector) || undefined,
    correction: asString(row.correction ?? row.errata ?? row.note) || undefined,
    recordedAt: asString(row.recordedAt ?? row.at ?? row.recordedTime) || new Date(0).toISOString(),
    seq: asInteger(row.seq ?? row.sequence) ?? index + 1,
  }
}

function normalizePacket(raw: unknown, index: number, errors: string[]): MergePacket | undefined {
  if (!raw || typeof raw !== 'object') {
    errors.push(`第 ${index + 1} 个收卷包不是对象。`)
    return undefined
  }
  const row = raw as Record<string, unknown>
  const packetId = asString(row.packetId ?? row.id ?? row.batchId) || `PACKET-${index + 1}`
  const rawRecords = Array.isArray(row.records) ? row.records
    : Array.isArray(row.items) ? row.items
      : Array.isArray(row.stubs) ? row.stubs
        : [raw]
  const records = rawRecords
    .map((record, recordIndex) => normalizeStub(record, recordIndex, packetId, errors))
    .filter((record): record is StubRecord => Boolean(record))
  if (!records.length) return undefined
  return {
    packetId,
    origin: asString(row.origin ?? row.source ?? row.from) || packetId,
    exportedAt: asString(row.exportedAt ?? row.createdAt ?? row.at) || new Date(0).toISOString(),
    records,
  }
}

/** 接受：单个收卷包、收卷包数组、{ packets | batches } 包装，或直接的联记录数组。 */
export function parseMergeInput(input: unknown): { packets: MergePacket[]; errors: string[] } {
  const errors: string[] = []
  let rawPackets: unknown[] = []

  if (typeof input === 'string') {
    const text = input.trim()
    if (!text) return { packets: [], errors: ['请粘贴收卷包 JSON，或点击「载入演练收卷包」。'] }
    try {
      input = JSON.parse(text)
    } catch (error) {
      return { packets: [], errors: ['收卷包 JSON 解析失败：' + (error as Error).message] }
    }
  }

  if (Array.isArray(input)) {
    rawPackets = input
  } else if (input && typeof input === 'object') {
    const object = input as Record<string, unknown>
    if (Array.isArray(object.packets)) rawPackets = object.packets
    else if (Array.isArray(object.batches)) rawPackets = object.batches
    else if (Array.isArray(object.records) || Array.isArray(object.items) || Array.isArray(object.stubs)) {
      rawPackets = [input]
    } else if (object.packetId || object.paperId || object.stubId) {
      rawPackets = [input]
    } else {
      errors.push('无法识别的收卷格式：需要收卷包数组，或含 packets / records 字段的对象。')
    }
  } else {
    errors.push('收卷内容必须是 JSON 对象或数组。')
  }

  const packets = rawPackets
    .map((raw, index) => normalizePacket(raw, index, errors))
    .filter((packet): packet is MergePacket => Boolean(packet))
  return { packets, errors }
}

// ── 演练数据：今晚的焦点卷与同名听者的另一张卷 ──────────────────────

const focalBottom: StubRecord = {
  stubId: `${FOCAL_PAPER_ID}#bottom#TAB-A`,
  paperId: FOCAL_PAPER_ID,
  paperTitle: '人声卷',
  listenerName: '林照',
  comparison: '人声码率',
  tabletId: 'TAB-A',
  tabletLabel: '平板甲',
  stub: 'bottom',
  stubLabel: '底联',
  valid: 10,
  correct: 8,
  omitted: 0,
  revision: 1,
  status: 'listener-signed',
  signed: true,
  signer: '林照（听者签字）',
  correction: '',
  recordedAt: '2026-12-06T18:05:00+08:00',
  seq: 101,
}

const focalFace: StubRecord = {
  stubId: `${FOCAL_PAPER_ID}#face#TAB-B`,
  paperId: FOCAL_PAPER_ID,
  paperTitle: '人声卷',
  listenerName: '林照',
  comparison: '人声码率',
  tabletId: 'TAB-B',
  tabletLabel: '平板乙',
  stub: 'face',
  stubLabel: '面联',
  valid: 10,
  correct: 9,
  omitted: 0,
  revision: 2,
  status: 'teacher-corrected',
  signed: false,
  correctedBy: '授课老师',
  correction: '老师勘误：第 7 轮原记“错”，复核音频后改判“对”；其余 9 轮与听者签字底联一致。勘误后听者尚未在面联补签。',
  recordedAt: '2026-12-06T18:21:00+08:00',
  seq: 102,
}

/** 同名听者「林照」的另一张卷（低频均衡），必须与焦点人声卷分开计算。 */
const sameNameOtherPaper: StubRecord = {
  stubId: `${SAME_NAME_PAPER_ID}#bottom#TAB-A`,
  paperId: SAME_NAME_PAPER_ID,
  paperTitle: '低频均衡卷',
  listenerName: '林照',
  comparison: '低频均衡',
  tabletId: 'TAB-A',
  tabletLabel: '平板甲',
  stub: 'bottom',
  stubLabel: '底联',
  valid: 12,
  correct: 9,
  omitted: 0,
  revision: 1,
  status: 'listener-signed',
  signed: true,
  signer: '林照（听者签字）',
  correction: '同名听者的不同卷，卷号不同，单独成卷。',
  recordedAt: '2026-12-06T18:12:00+08:00',
  seq: 103,
}

/** 两台平板各自离线导出的收卷包：甲照签字底联，乙照勘误面联。 */
export const demoPackets: MergePacket[] = [
  {
    packetId: 'TAB-A-PACKET-20261206-1805',
    origin: '平板甲 · 离线收卷包（照听者签字底联录入，含同听者另一张卷）',
    exportedAt: '2026-12-06T18:30:00+08:00',
    records: [focalBottom, sameNameOtherPaper],
  },
  {
    packetId: 'TAB-B-PACKET-20261206-1821',
    origin: '平板乙 · 离线收卷包（照老师勘误后尚未补签的面联录入）',
    exportedAt: '2026-12-06T18:31:00+08:00',
    records: [focalFace],
  },
]

/**
 * 核定后乱序补传的旧记录：平板甲队列里的签字底联导出包晚到。
 * 以「晚到投递」身份给一条新的投递记录号，但卷修订仍是 r1（旧于核定 r2），
 * 用以验证核定锁；同一 stubId 的原样重传则走联记录去重路径。
 */
export function buildLateOldPacket(now: string): MergePacket {
  return {
    packetId: 'TAB-A-LATE-OLD-01',
    origin: '平板甲 · 乱序补传的旧收卷包（核定后才到达）',
    exportedAt: now,
    records: [{
      ...focalBottom,
      stubId: `${FOCAL_PAPER_ID}#bottom#TAB-A#late-delivery`,
      seq: 90,
      recordedAt: focalBottom.recordedAt,
      correction: '旧队列补传：内容仍为听者签字底联 10 轮 8 对。',
    }],
  }
}

// ── 联间差异与采用说明 ─────────────────────────────────────────────

const COUNT_FIELDS = [
  { key: 'valid' as const, label: '有效轮', unit: '轮' },
  { key: 'correct' as const, label: '答对', unit: '对' },
  { key: 'omitted' as const, label: '排除轮', unit: '轮' },
]

function buildDiffs(baseline: StubRecord | undefined, adopted: StubRecord): DiffLine[] {
  return COUNT_FIELDS.map(field => {
    const base = baseline ? baseline[field.key] : adopted[field.key]
    const value = adopted[field.key]
    const delta = value - base
    let text: string
    if (!baseline || baseline.stubId === adopted.stubId) {
      text = `${field.label}：${value} ${field.unit}（本卷仅收到这一联，暂无联间差异）。`
    } else if (delta === 0) {
      text = `${field.label}：签字${baseline.stubLabel}与采用${adopted.stubLabel}均为 ${value} ${field.unit}，无差异。`
    } else {
      text = `${field.label}：听者签字${baseline.stubLabel} ${base} ${field.unit} → 采用${adopted.stubLabel} ${value} ${field.unit}（相差 ${delta > 0 ? '+' : ''}${delta} ${field.unit}）。`
    }
    return { key: field.key, label: field.label, baseline: base, adopted: value, delta, text }
  })
}

function selectAdopted(stubs: StubRecord[]): StubRecord {
  return [...stubs].sort((a, b) =>
    b.revision - a.revision
    || b.seq - a.seq
    || b.recordedAt.localeCompare(a.recordedAt)
    || a.stubId.localeCompare(b.stubId))[0]
}

function signedBaselineOf(stubs: StubRecord[]): StubRecord | undefined {
  return stubs
    .filter(record => record.status === 'listener-signed' || (record.signed && record.stub === 'bottom'))
    .sort((a, b) => b.revision - a.revision || b.seq - a.seq)[0]
}

function buildAdoptionNote(paper: PaperMerge): string {
  const adopted = paper.adopted
  const score = `${adopted.valid} 轮中答对 ${adopted.correct} 对`
  const lock = paper.status === 'approved'
    ? '该卷已经复核核定，以上即核定数。'
    : '今晚先按此数报送暂定成绩；听者补签并核定后转为正式数。'
  if (adopted.stub === 'face') {
    const pending = adopted.status === 'teacher-corrected' ? '，老师勘误后听者尚未补签' : ''
    return `采用${adopted.tabletLabel}回传的「${adopted.stubLabel}」（${adopted.correctedBy ?? '老师'}勘误版，修订 r${adopted.revision}${pending}）作为${lock.includes('核定') ? '核定' : '今晚暂定'}计数：${score}。${lock}`
  }
  return `采用${adopted.tabletLabel}回传的听者签字「${adopted.stubLabel}」（修订 r${adopted.revision}）作为计数：${score}。${lock}`
}

function buildDiscrepancy(paper: PaperMerge): string {
  const baseline = paper.signedBaseline
  if (!baseline || baseline.stubId === paper.adoptedStubId) {
    return '本卷目前只收到一联记录，没有另一联可对照；同名听者的其他卷按卷号分开计算，不受本卷影响。'
  }
  const changed = paper.diffs.filter(diff => diff.delta !== 0)
  const changedPhrase = changed.map(diff => {
    const unit = diff.key === 'correct' ? '对' : '轮'
    return `${diff.label} ${diff.baseline}${unit} → ${diff.adopted}${unit}（${diff.delta > 0 ? '多' : '少'} ${Math.abs(diff.delta)}${unit}）`
  })
  const parts = [
    `另一联是${baseline.tabletLabel}照听者签过字的「${baseline.stubLabel}」：${baseline.valid} 轮中答对 ${baseline.correct} 对，作为签署基线完整留档，不覆盖、不删除。`,
    changed.length
      ? `两联差在：${changedPhrase.join('；')}。`
      : '两联各项轮数与对数额完全一致，没有计数差异。',
  ]
  if (paper.adopted.correction) parts.push(`勘误依据：${paper.adopted.correction}`)
  return parts.join('')
}

function recomputePaper(paper: PaperMerge): void {
  if (paper.status === 'approved') {
    const approvedRevision = paper.approvedRevision ?? paper.adoptedRevision
    const locked = paper.stubs.find(record => record.stubId === paper.adoptedStubId)
      ?? paper.stubs
        .filter(record => record.revision <= approvedRevision)
        .sort((a, b) => b.revision - a.revision || b.seq - a.seq)[0]
    if (locked) paper.adopted = locked
    paper.adoptedStubId = paper.adopted.stubId
    paper.adoptedRevision = paper.adopted.revision
    paper.pendingStubId = paper.stubs
      .filter(record => record.revision > paper.adoptedRevision)
      .sort((a, b) => b.revision - a.revision)[0]?.stubId
  } else {
    paper.adopted = selectAdopted(paper.stubs)
    paper.adoptedStubId = paper.adopted.stubId
    paper.adoptedRevision = paper.adopted.revision
    paper.pendingStubId = undefined
  }
  paper.signedBaseline = signedBaselineOf(paper.stubs)
  paper.signedStubId = paper.signedBaseline?.stubId
  paper.diffs = buildDiffs(
    paper.signedBaseline && paper.signedStubId !== paper.adoptedStubId ? paper.signedBaseline : undefined,
    paper.adopted,
  )
  paper.adoptionNote = buildAdoptionNote(paper)
  paper.discrepancy = buildDiscrepancy(paper)
}

// ── 合并归约（幂等核心） ───────────────────────────────────────────

export type AdoptionChange = { paperId: string; adoptedStubId: string; previousStubId?: string; changed: boolean }
export type StaleHit = { paperId: string; stubId: string; reason: string }

export type MergeApplyResult = {
  requestId: string
  repeated: boolean
  fatal: string
  appliedPacketIds: string[]
  duplicatePacketIds: string[]
  paperIds: string[]
  adoptions: AdoptionChange[]
  stale: StaleHit[]
  events: MergeEvent[]
}

function clonePaper(paper: PaperMerge): PaperMerge {
  return { ...paper, stubs: [...paper.stubs], stale: [...paper.stale], diffs: [...paper.diffs] }
}

export function applyMergeRequest(
  prev: MergeState,
  packets: MergePacket[],
  requestId: string,
  now: string,
): { state: MergeState; result: MergeApplyResult } {
  const result: MergeApplyResult = {
    requestId, repeated: false, fatal: '',
    appliedPacketIds: [], duplicatePacketIds: [], paperIds: [],
    adoptions: [], stale: [], events: [],
  }
  const hash = stableHash(packets)
  const priorRequest = prev.requests.find(request => request.requestId === requestId)
  if (priorRequest) {
    if (priorRequest.hash !== hash) {
      result.fatal = '同一合并请求编号对应了不同的收卷内容；请为新内容生成新的合并请求。'
      return { state: prev, result }
    }
    result.repeated = true
    result.paperIds = [...priorRequest.paperIds]
    const event = makeEvent(
      now, requestId, 'retry-replay',
      `合并请求 ${shortId(requestId)} 已处理过（涉及 ${priorRequest.paperIds.length} 张卷）；本次为重试，直接沿用首次合并结果，未重复计分。`,
    )
    result.events = [event]
    return { state: { ...prev, events: capEvents([event, ...prev.events]) }, result }
  }

  const papers = new Map(prev.papers.map(paper => [paper.paperId, clonePaper(paper)]))
  const packetIds = new Set(prev.packetIds)
  const touchedPaperIds = new Set<string>()
  const events: MergeEvent[] = []

  const touchPaper = (record: StubRecord): PaperMerge => {
    touchedPaperIds.add(record.paperId)
    let paper = papers.get(record.paperId)
    if (!paper) {
      paper = {
        paperId: record.paperId,
        paperTitle: record.paperTitle,
        listenerName: record.listenerName,
        comparison: record.comparison,
        status: 'provisional' as PaperStatus,
        stubs: [],
        adoptedStubId: record.stubId,
        adoptedRevision: record.revision,
        adopted: record,
        diffs: [],
        adoptionNote: '',
        discrepancy: '',
        stale: [],
      }
      papers.set(record.paperId, paper)
    }
    return paper
  }

  for (const packet of packets) {
    if (packetIds.has(packet.packetId)) {
      result.duplicatePacketIds.push(packet.packetId)
      const event = makeEvent(now, requestId, 'packet-duplicate',
        `收卷包 ${packet.packetId}（${packet.origin}）此前已合并，整包跳过，不重复计分。`)
      events.push(event)
      continue
    }
    packetIds.add(packet.packetId)
    result.appliedPacketIds.push(packet.packetId)

    for (const record of packet.records) {
      const paper = touchPaper(record)
      if (paper.stubs.some(stub => stub.stubId === record.stubId)) {
        const event = makeEvent(now, requestId, 'record-duplicate',
          `卷 ${record.paperId} 的${record.stubLabel}（${record.stubId}）判读时只算一份，重复到达已去重。`, record.paperId)
        events.push(event)
        continue
      }

      if (paper.status === 'approved') {
        const approvedRevision = paper.approvedRevision ?? paper.adoptedRevision
        if (record.revision <= approvedRevision) {
          const reason = `该卷已核定（采用 r${approvedRevision}，${paper.adopted.correct}/${paper.adopted.valid}）；核定后乱序到达的旧记录为 r${record.revision}（${record.valid} 轮 ${record.correct} 对），仍用核定数，未覆盖。`
          paper.stale.push({ stubId: record.stubId, revision: record.revision, at: now, reason })
          result.stale.push({ paperId: paper.paperId, stubId: record.stubId, reason })
          events.push(makeEvent(now, requestId, 'stale-ignored', `【旧记录拦截】${record.paperId} 收到${record.tabletLabel}${record.stubLabel} r${record.revision}：${reason}`, record.paperId))
          paper.stubs.push(record)
          continue
        }
        paper.stubs.push(record)
        paper.pendingStubId = record.stubId
        events.push(makeEvent(now, requestId, 'revision-pending',
          `卷 ${record.paperId} 收到更高修订 r${record.revision} 的新联；核定数仍锁定 r${approvedRevision}，须重新核定后才改用。`, record.paperId))
        continue
      }

      paper.stubs.push(record)
    }
    events.push(makeEvent(now, requestId, 'merge',
      `收卷包 ${packet.packetId}（${packet.origin}）已并入合并台账，含 ${packet.records.length} 条联记录。`))
  }

  const adoptions: AdoptionChange[] = []
  for (const paperId of touchedPaperIds) {
    const paper = papers.get(paperId)
    if (!paper) continue
    const previousStubId = paper.adoptedStubId
    recomputePaper(paper)
    adoptions.push({
      paperId,
      adoptedStubId: paper.adoptedStubId,
      previousStubId: previousStubId === paper.adoptedStubId ? undefined : previousStubId,
      changed: previousStubId !== paper.adoptedStubId,
    })
  }
  result.adoptions = adoptions
  result.paperIds = [...touchedPaperIds]
  result.events = events

  const requestRecord = {
    requestId, hash, at: now,
    packetIds: result.appliedPacketIds,
    paperIds: result.paperIds,
  }
  const state: MergeState = {
    papers: [...papers.values()],
    packetIds: [...packetIds],
    requests: [...prev.requests, requestRecord],
    events: capEvents([...events.reverse(), ...prev.events]),
  }
  return { state, result }
}

/** 复核员核定一张卷：锁定当前采用联的计数，之后旧记录不得覆盖。 */
export function approvePaperLedger(
  prev: MergeState,
  paperId: string,
  by: string,
  now: string,
): { state: MergeState; error?: string } {
  const paper = prev.papers.find(item => item.paperId === paperId)
  if (!paper) return { state: prev, error: '没有找到这张卷的合并记录。' }
  if (paper.status === 'approved') return { state: prev, error: '该卷已经核定，继续沿用核定数；重复核定不会改数。' }

  const papers = prev.papers.map(item => item.paperId === paperId
    ? {
        ...item,
        status: 'approved' as PaperStatus,
        approvedAt: now,
        approvedBy: by,
        approvedRevision: item.adoptedRevision,
      }
    : item)
  const target = papers.find(item => item.paperId === paperId)!
  recomputePaper(target)
  const event = makeEvent(now, cryptoRandomish(), 'approve',
    `卷 ${paperId} 已核定：采用${target.adopted.tabletLabel}「${target.adopted.stubLabel}」r${target.adoptedRevision}（${target.adopted.valid} 轮 ${target.adopted.correct} 对）`
    + (target.adopted.stub === 'face' ? '，老师勘误面联视同听者补签确认' : '，听者签署底联确认')
    + '；此后乱序传来的旧记录仍用此核定数。', paperId)
  return { state: { ...prev, papers, events: capEvents([event, ...prev.events]) } }
}

// 事件 id 不需要密码学强度；浏览器环境直接用 randomUUID，测试环境退化为时间戳随机串。
function cryptoRandomish(): string {
  const globalCrypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (globalCrypto?.randomUUID) return globalCrypto.randomUUID()
  return 'evt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
}

// ── 合并卷 → 判读答卷（一卷一条 Item） ─────────────────────────────

export function paperToItem(paper: PaperMerge): Item {
  const adopted = paper.adopted
  const provenance = paper.status === 'approved'
    ? `【已核定】采用${adopted.tabletLabel}·${adopted.stubLabel}（修订 r${adopted.revision}）：${adopted.valid} 轮 ${adopted.correct} 对，核定人 ${paper.approvedBy ?? '复核员'}。`
    : `【今晚暂定成绩】采用${adopted.tabletLabel}·${adopted.stubLabel}（修订 r${adopted.revision}，${adopted.stub === 'face' ? '老师勘误后听者尚未补签' : '听者签字版'}）：${adopted.valid} 轮 ${adopted.correct} 对。`
  return {
    id: `paper:${paper.paperId}`,
    name: `听者 ${paper.listenerName} · ${paper.paperTitle}`,
    group: '离线收卷合并',
    values: {
      comparison: paper.comparison,
      valid: adopted.valid,
      correct: adopted.correct,
      omitted: adopted.omitted,
    },
    note: provenance + paper.discrepancy,
    paper: { paperId: paper.paperId, adoptedStubId: paper.adoptedStubId, status: paper.status },
  }
}

/** 以 paperId 为稳定键 upsert 派生答卷；每张卷在 items 中恰好一条。 */
export function syncPaperItems(items: Item[], papers: PaperMerge[]): Item[] {
  const derived = new Map(papers.map(paper => [`paper:${paper.paperId}`, paperToItem(paper)]))
  const synced = items.map(item => derived.get(item.id) ?? item)
  const existing = new Set(items.map(item => item.id))
  for (const [id, item] of derived) {
    if (!existing.has(id)) synced.push(item)
  }
  return synced
}

/** 判读层兜底去重：同一 paperId 即使混入重复答卷，也只计第一份（合并台账保证正常只有一份）。 */
export function deduplicatePaperItems(items: Item[]): Item[] {
  const seen = new Set<string>()
  return items.filter(item => {
    const paperId = item.paper?.paperId
    if (!paperId) return true
    if (seen.has(paperId)) return false
    seen.add(paperId)
    return true
  })
}

// ── 暂定成绩导出报告 ───────────────────────────────────────────────

export type MergeReport = {
  document: string
  generatedAt: string
  rules: string[]
  focal: {
    paperId: string
    listenerName: string
    paperTitle: string
    status: PaperStatus
    adoptedCopy: string
    adopted: { valid: number; correct: number; ratePercent: number }
    signedBaseline?: { copy: string; valid: number; correct: number; ratePercent: number }
    discrepancy: string
    diffs: DiffLine[]
  } | null
  papers: PaperMerge[]
  events: MergeEvent[]
}

export function scoreRate(correct: number, valid: number): number {
  if (valid <= 0) return 0
  return Math.round((correct / valid) * 1000) / 10
}

export function buildMergeReport(merge: MergeState, generatedAt = new Date().toISOString()): MergeReport {
  const focal = merge.papers.find(paper => paper.paperId === FOCAL_PAPER_ID) ?? merge.papers.find(paper => paper.stubs.length > 1) ?? null
  return {
    document: '耳廊听音课 · 离线收卷合并暂定成绩',
    generatedAt,
    rules: [
      '同一卷按卷号归并，采用哪一联与另一联差异逐字标注。',
      '同名听者的不同卷分开计算；同一卷在判读时只算一份。',
      '今晚暂定采用老师勘误后的面联计数，听者签字底联作为签署基线留档。',
      '核定后乱序到达的旧记录仍用核定数；合并重试按请求幂等，不重复计分。',
    ],
    focal: focal ? {
      paperId: focal.paperId,
      listenerName: focal.listenerName,
      paperTitle: focal.paperTitle,
      status: focal.status,
      adoptedCopy: `${focal.adopted.tabletLabel}「${focal.adopted.stubLabel}」r${focal.adoptedRevision}`,
      adopted: { valid: focal.adopted.valid, correct: focal.adopted.correct, ratePercent: scoreRate(focal.adopted.correct, focal.adopted.valid) },
      signedBaseline: focal.signedBaseline ? {
        copy: `${focal.signedBaseline.tabletLabel}「${focal.signedBaseline.stubLabel}」r${focal.signedBaseline.revision}`,
        valid: focal.signedBaseline.valid,
        correct: focal.signedBaseline.correct,
        ratePercent: scoreRate(focal.signedBaseline.correct, focal.signedBaseline.valid),
      } : undefined,
      discrepancy: focal.discrepancy,
      diffs: focal.diffs,
    } : null,
    papers: merge.papers,
    events: merge.events,
  }
}
