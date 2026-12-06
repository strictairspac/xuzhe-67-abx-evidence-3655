import type { Field, Item } from '../core/types'

export const fields: Field[] = [
  {"key": "comparison", "label": "预设比较组", "type": "select", "options": ["人声码率", "低频均衡", "环境声压缩"]},
  {"key": "valid", "label": "有效轮数", "type": "number", "unit": "轮", "min": 0, "max": 100, "step": 1},
  {"key": "correct", "label": "有效答对", "type": "number", "unit": "轮", "min": 0, "max": 100, "step": 1},
  {"key": "omitted", "label": "排除轮数", "type": "number", "unit": "轮", "min": 0, "max": 100, "step": 1},
]

export const seedRecords: Item[] = [
  {"id": "AB01", "name": "听者 冬遥 · 人声", "group": "录音棚甲", "values": {"comparison": "人声码率", "valid": 12, "correct": 11, "omitted": 1}, "note": "有一轮耳机松动，中断轮独列。"},
  {"id": "AB02", "name": "听者 远亭 · 人声", "group": "录音棚乙", "values": {"comparison": "人声码率", "valid": 12, "correct": 10, "omitted": 0}, "note": "顺序随机，按首轮脚本记录。"},
  {"id": "AB03", "name": "听者 檐微 · 低频", "group": "录音棚甲", "values": {"comparison": "低频均衡", "valid": 12, "correct": 10, "omitted": 0}, "note": "对同一片段进行低频微调对照。"},
  {"id": "AB04", "name": "听者 星阑 · 低频", "group": "录音棚乙", "values": {"comparison": "低频均衡", "valid": 12, "correct": 8, "omitted": 2}, "note": "试听中断两轮，排除后恰为十二轮。"},
  {"id": "AB05", "name": "听者 书舟 · 环境声", "group": "录音棚甲", "values": {"comparison": "环境声压缩", "valid": 12, "correct": 7, "omitted": 0}, "note": "环境声底来自同一录音。"},
  {"id": "AB06", "name": "听者 闻乔 · 环境声", "group": "录音棚乙", "values": {"comparison": "环境声压缩", "valid": 12, "correct": 6, "omitted": 1}, "note": "中途拔插一次，之后另起有效轮。"},
]
