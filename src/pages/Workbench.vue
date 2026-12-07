<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { meta } from '../core/workspace'
import { controls, scenarios } from '../domain/controls'
import { proofBlockedMap } from '../core/merge'
import { useWorkspace, workspace } from '../store'
import FieldInput from '../components/FieldInput.vue'
import ResultPanel from '../components/ResultPanel.vue'
import ScenarioPicker from '../components/ScenarioPicker.vue'
import SectionHead from '../components/SectionHead.vue'

const route = useRoute()
const app = useWorkspace()
const scenarioIndex = ref(0)
const values = ref({ ...scenarios[0].values })
const error = ref('')
const run = computed(() => app.state.runs[0])

/** 底稿合并页「核对甲乙新码」带入的记录 id。 */
const pickIds = computed(() =>
  String(route.query.pick ?? '').split(',').map(id => id.trim()).filter(Boolean),
)
/** 换码途中同码、禁止进入校样的记录（随合并台账实时派生）。 */
const blockedMap = computed(() => proofBlockedMap(app.state.merge))
const blockedEntries = computed(() => [...blockedMap.value.entries()])
const blockedIds = computed(() => new Set(blockedMap.value.keys()))

function isBlocked(id: string) {
  return blockedIds.value.has(id)
}
function isChecked(id: string) {
  return !excluded.value.includes(id) && !blockedIds.value.has(id)
}

/** 初始勾选：有 pick 时只勾带入记录；同码锁定记录强制排除。 */
function initialExcluded(): string[] {
  const allIds = app.state.items.map(item => item.id)
  const result = pickIds.value.length ? allIds.filter(id => !pickIds.value.includes(id)) : []
  for (const id of blockedIds.value) {
    if (!result.includes(id)) result.push(id)
  }
  return result
}
const excluded = ref<string[]>(initialExcluded())

function choose(index: number) {
  scenarioIndex.value = index
  values.value = { ...scenarios[index].values }
  error.value = ''
}
function toggle(id: string) {
  if (isBlocked(id)) return
  excluded.value = excluded.value.includes(id) ? excluded.value.filter(value => value !== id) : [...excluded.value, id]
}
function submit() {
  const selected = app.state.items.filter(item => isChecked(item.id)).map(item => item.id)
  error.value = workspace.run(values.value, scenarios[scenarioIndex.value].name, selected)
}
</script>

<template>
  <main>
    <SectionHead :title="meta.modules[2]" hint="选择方案与输入记录，生成可以复核的结果。">
      <RouterLink class="app-link workbench-merge-link" to="/records">回到底稿合并页</RouterLink>
    </SectionHead>
    <div class="work-grid">
      <form class="panel" novalidate @submit.prevent="submit">
        <h2>演算方案</h2><ScenarioPicker :active="scenarioIndex" @choose="choose" />
        <div class="form-grid compact">
          <FieldInput v-for="field in controls" :key="field.key" :field="field" :value="values[field.key] ?? ''"
            @change="values[field.key] = $event" />
        </div>
        <fieldset class="checklist"><legend>输入记录</legend>
          <p v-if="blockedEntries.length" class="checklist-alert" role="alert" data-testid="proof-blocked-alert">
            换码途中的两张同码签不能进入校样：
            <span v-for="[id, block] in blockedEntries" :key="id">{{ block.marks.join('、') }}（{{ block.code }}）</span>
            ，请先回到底稿页完成中断重试。
          </p>
          <p v-else-if="pickIds.length" class="checklist-hint" data-testid="proof-pick-hint">
            已从底稿合并页带入甲乙换码版的 {{ pickIds.length }} 条新码记录，可直接运行今晚核对。
          </p>
          <label
            v-for="item in app.state.items"
            :key="item.id"
            :class="{ 'is-blocked': isBlocked(item.id) }"
            :data-testid="isBlocked(item.id) ? 'proof-item-blocked' : undefined"
          >
            <input
              type="checkbox"
              :checked="isChecked(item.id)"
              :disabled="isBlocked(item.id)"
              :aria-label="item.name + (isBlocked(item.id) ? '（同码锁定，不能进入校样）' : '')"
              @change="toggle(item.id)"
            />
            <span>{{ item.name }}</span>
            <StatusPill v-if="isBlocked(item.id)" tone="warn">同码 · 禁校样</StatusPill>
            <small v-if="isBlocked(item.id)" class="block-reason">{{ blockedMap.get(item.id)?.reason }}</small>
          </label>
        </fieldset>
        <div class="actions"><AppButton primary type="submit" :disabled="app.state.role === 'reader'">{{ meta.action }}</AppButton>
          <RouterLink v-if="run" class="app-link" to="/handoff">转到{{ meta.modules[3] }}</RouterLink>
        </div>
        <p v-if="error" class="feedback" role="alert">{{ error }}</p>
      </form>
      <ResultPanel v-if="run" :result="run.result" />
      <section v-else class="panel"><h2>等待演算</h2><p>{{ meta.method }}</p></section>
    </div>
  </main>
</template>
