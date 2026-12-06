export type InputValue = string | number
export type Field = { key: string; label: string; type: 'number' | 'text' | 'select'; unit?: string; min?: number; max?: number; step?: number; options?: string[] }
export type Item = { id: string; name: string; group: string; values: Record<string, InputValue>; note: string; paper?: PaperRef }
export type Scenario = { name: string; description: string; values: Record<string, InputValue> }
export type Tone = 'good' | 'warn' | 'neutral'
export type Finding = { id: string; title: string; detail: string; value: string; tone: Tone }
export type Metric = { label: string; value: string; detail: string }
export type Mark = { label: string; value: number; limit?: number; group?: string }
export type PlotBlock = { x: number; y: number; width: number; height: number; label?: string; tone?: Tone }
export type PlotPath = { points: [number, number][]; tone?: Tone }
export type PlotLayout = { width: number; height: number; blocks?: PlotBlock[]; paths?: PlotPath[] }
export type Plot = { title: string; unit: string; marks: Mark[]; variant: 'bars' | 'line' | 'range' | 'matrix' | 'stack'; layout?: PlotLayout }
export type Result = { headline: string; summary: string; metrics: Metric[]; findings: Finding[]; plot: Plot }
export type Parameters = Record<string, InputValue>

export type Role = 'operator' | 'reviewer' | 'reader'
export type Snapshot = { id: string; at: string; scenario: string; parameters: Parameters; inputs: string[]; result: Result }
export type Handoff = { runId: string; at: string; note: string }

// ── 两台平板离线收卷后的「联」合并模型 ─────────────────────────────
// 同一卷（paperId）可能有两联：听者签字的底联与老师勘误后尚未补签的面联。
export type StubKind = 'bottom' | 'face'
export type StubStatus = 'listener-signed' | 'teacher-corrected' | 'listener-re-signed'
export type PaperStatus = 'provisional' | 'approved'

export type StubRecord = {
  stubId: string
  paperId: string
  paperTitle: string
  listenerName: string
  comparison: string
  tabletId: string
  tabletLabel: string
  stub: StubKind
  stubLabel: string
  valid: number
  correct: number
  omitted: number
  /** 卷修订序号：听者签署底联为 r1，老师勘误面联为 r2；乱序旧记录靠它判定新旧。 */
  revision: number
  status: StubStatus
  signed: boolean
  signer?: string
  correctedBy?: string
  correction?: string
  recordedAt: string
  /** 平板离线录入/传输序号，用于同修订版本的稳定排序。 */
  seq: number
}

export type MergePacket = {
  packetId: string
  origin: string
  exportedAt: string
  records: StubRecord[]
}

export type DiffLine = {
  key: 'valid' | 'correct' | 'omitted'
  label: string
  baseline: number
  adopted: number
  delta: number
  text: string
}

export type StaleRecordNote = { stubId: string; revision: number; at: string; reason: string }

export type PaperMerge = {
  paperId: string
  paperTitle: string
  listenerName: string
  comparison: string
  status: PaperStatus
  /** 该卷收到过的全部联记录（按 stubId 去重）。 */
  stubs: StubRecord[]
  adoptedStubId: string
  adoptedRevision: number
  adopted: StubRecord
  signedStubId?: string
  signedBaseline?: StubRecord
  /** 核定后又收到更高修订的新联时挂起，不自动覆盖核定数。 */
  pendingStubId?: string
  diffs: DiffLine[]
  /** 明确说明采用哪一联、用于今晚何种成绩。 */
  adoptionNote: string
  /** 明确说明另一联差在哪。 */
  discrepancy: string
  stale: StaleRecordNote[]
  approvedAt?: string
  approvedBy?: string
  approvedRevision?: number
}

export type MergeEventType =
  | 'merge'
  | 'retry-replay'
  | 'packet-duplicate'
  | 'record-duplicate'
  | 'stale-ignored'
  | 'revision-pending'
  | 'approve'

export type MergeEvent = {
  at: string
  requestId: string
  type: MergeEventType
  message: string
  paperId?: string
}

export type MergeRequestRecord = {
  requestId: string
  hash: string
  at: string
  packetIds: string[]
  paperIds: string[]
}

export type MergeState = {
  papers: PaperMerge[]
  packetIds: string[]
  requests: MergeRequestRecord[]
  events: MergeEvent[]
}

/** 答卷与卷的绑定：同一 paperId 在判读时只允许一份。 */
export type PaperRef = { paperId: string; adoptedStubId: string; status: PaperStatus }

export type State = { items: Item[]; runs: Snapshot[]; handoffs: Handoff[]; role: Role; merge: MergeState }
