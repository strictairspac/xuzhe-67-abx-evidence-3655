<script setup lang="ts">
import type { Field, Item } from '../core/types'
defineProps<{ items: Item[]; fields: Field[]; editable: boolean }>()
defineEmits<{ edit: [item: Item] }>()
</script>

<template>
  <div v-if="!items.length" class="empty">没有符合条件的记录。请调整搜索或分组。</div>
  <div v-else class="table-scroll"><table aria-label="业务记录">
    <thead><tr><th scope="col">记录名称</th><th scope="col">分组</th>
      <th v-for="field in fields" :key="field.key" scope="col">{{ field.label }} <small v-if="field.unit">{{ field.unit }}</small></th>
      <th scope="col">备注</th><th v-if="editable" scope="col">操作</th>
    </tr></thead>
    <tbody><tr v-for="item in items" :key="item.id"><th scope="row">
      {{ item.name }}
      <StatusPill v-if="item.paper" class="record-paper-tag" :tone="item.paper.status === 'approved' ? 'good' : 'warn'">
        {{ item.paper.status === 'approved' ? '合并卷·已核定' : '合并卷·暂定' }}
      </StatusPill>
    </th><td>{{ item.group }}</td>
      <td v-for="field in fields" :key="field.key">{{ item.values[field.key] }}</td><td>{{ item.note || '—' }}</td>
      <td v-if="editable"><AppButton class="small-button" :aria-label="'编辑 ' + item.name" @click="$emit('edit', item)">编辑</AppButton></td>
    </tr></tbody>
  </table></div>
</template>
