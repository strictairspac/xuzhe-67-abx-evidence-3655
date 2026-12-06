import type { Field, Scenario } from '../core/types'

export const controls: Field[] = [
  {"key": "alpha", "label": "显著性门槛", "type": "number", "unit": "%", "min": 0.1, "max": 20, "step": 0.1},
  {"key": "minimum", "label": "每组最少有效轮", "type": "number", "unit": "轮", "min": 1, "max": 200, "step": 1},
  {"key": "method", "label": "组别校正", "type": "select", "options": ["Holm 逐步校正", "仅看组内概率"]},
]

export const scenarios: Scenario[] = [
  {"name": "课堂常规判读", "description": "使用 5% 显著性门槛并对多组结果做 Holm 校正。", "values": {"alpha": 5, "minimum": 20, "method": "Holm 逐步校正"}},
  {"name": "严门槛复核", "description": "提高要求至 1%，仍对三组结果校正。", "values": {"alpha": 1, "minimum": 20, "method": "Holm 逐步校正"}},
  {"name": "补测门槛检查", "description": "每组至少 30 轮，提前检查哪些组需要补测。", "values": {"alpha": 5, "minimum": 30, "method": "Holm 逐步校正"}},
]
