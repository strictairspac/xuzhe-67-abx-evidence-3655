import type { Handoff, MergeState, Snapshot } from './types'
import { meta } from './workspace'
import { buildMergeReport } from '../domain/merge'

function downloadJson(filename: string, data: unknown) {
  const text = JSON.stringify(data, null, 2)
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }))
  const anchor = Object.assign(document.createElement('a'), {
    href: url,
    download: filename,
  })
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function exportHandoff(run: Snapshot, handoff?: Handoff) {
  downloadJson(meta.slug + '-' + run.id.slice(0, 8) + '.json', {
    workspace: meta.title,
    run,
    handoff: handoff ?? null,
  })
}

/** 导出今晚的离线收卷合并暂定成绩（含采用联、另一联差异、防重与核定事件）。 */
export function exportMergeReport(merge: MergeState) {
  downloadJson(meta.slug + '-merge-provisional.json', buildMergeReport(merge))
}
