<script setup lang="ts">
import { computed, ref } from 'vue'
import { useWorkspace, workspace } from '../store'
import {
  MERGE_ITEM_IDS,
  MERGE_KEYS,
  availabilityHeadline,
  duplicateCodeGroups,
  versionMarks,
  type MergeEventKind,
  type MergeKey,
  type VersionTone,
} from '../core/merge'

const app = useWorkspace()
const session = computed(() => app.state.merge)
const marks = computed(() => versionMarks(session.value))
const headline = computed(() => availabilityHeadline(session.value))
const hazard = computed(() =>
  duplicateCodeGroups(session.value).find(group => group.keys.includes('jia') || group.keys.includes('yi')),
)
const labelKeys: MergeKey[] = MERGE_KEYS
const roleEditable = computed(() => app.state.role === 'operator')
const swap = computed(() => session.value.swap)
const notice = ref('')
const error = ref('')

const proofLink = computed(() => ({
  path: '/workbench',
  query: { pick: `${MERGE_ITEM_IDS.jia},${MERGE_ITEM_IDS.yi}` },
}))

function call(action: () => { error: string; notice: string }) {
  const result = action()
  error.value = result.error
  notice.value = result.notice
}

function eventTone(kind: MergeEventKind): VersionTone {
  if (kind === 'leg' || kind === 'complete') return 'good'
  if (kind === 'hazard') return 'danger'
  if (kind === 'hold') return 'warn'
  return 'neutral'
}

function eventLabel(kind: MergeEventKind): string {
  const labels: Record<MergeEventKind, string> = {
    info: '回传载入',
    leg: '换码腿',
    hazard: '同码检查点',
    complete: '换码完成',
    hold: '名称挂起',
    noop: '幂等校验',
  }
  return labels[kind]
}
</script>

<template>
  <section class="panel merge-board" data-testid="merge-board" aria-labelledby="merge-board-title">
    <div class="merge-head">
      <div>
        <h2 id="merge-board-title">离线回传合并 · 底稿版本标注</h2>
        <p>甲乙丙三张架签从同一版 V0 带走；回传时甲乙只互换条码（本店未动这两张），丙在两边各起了一个名字。在此完成合并并标明此刻可用的版本。</p>
      </div>
      <StatusPill :tone="swap.status === 'done' ? 'good' : swap.status === 'running' ? 'warn' : 'neutral'" data-testid="merge-status-pill">
        {{ swap.status === 'done' ? '甲乙换码已完成' : swap.status === 'running' ? '换码中断 · 待重试' : '回传稿待合并' }}
      </StatusPill>
    </div>

    <p class="merge-headline" data-testid="version-headline">{{ headline }}</p>

    <div class="merge-versions" data-testid="version-matrix">
      <h3>此时可用的版本</h3>
      <ul class="version-grid">
        <li
          v-for="mark in marks"
          :key="mark.id"
          class="version-card"
          :data-version-id="mark.id"
          :data-tone="mark.tone"
          :data-usable="String(mark.usableNow)"
          :data-proof="mark.proof"
        >
          <div class="version-card-top">
            <strong>{{ mark.title }}</strong>
            <span class="merge-badge" :data-tone="mark.tone">{{ mark.status }}</span>
          </div>
          <span class="version-scope">{{ mark.audience }}</span>
          <p>{{ mark.detail }}</p>
        </li>
      </ul>
    </div>

    <div v-if="hazard" class="merge-hazard" role="alert" data-testid="swap-hazard">
      <strong>换码途中的两张同码签不能进入校样。</strong>
      {{ hazard.keys.map(key => session.labels[key].mark).join('、') }} 当前条码同为
      <code class="code">{{ hazard.code }}</code>；两张签已在点阵校样中锁定。请在下方执行「中断后重试」，台账只补未落盘的腿。
    </div>

    <div class="merge-labels">
      <h3>三张架签的回传对账</h3>
      <div class="table-scroll">
        <table aria-label="甲乙丙回传合并明细" data-testid="merge-labels-table">
          <thead>
            <tr>
              <th scope="col">签号</th>
              <th scope="col">共同底版 V0</th>
              <th scope="col">本店现状</th>
              <th scope="col">离线回传</th>
              <th scope="col">合并台账当前值</th>
              <th scope="col">版本标注</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="key in labelKeys" :key="key" :data-label-key="key">
              <th scope="row"><span class="label-mark" aria-hidden="true">{{ session.labels[key].mark }}</span>{{ session.labels[key].mark }}架签</th>
              <td>
                <span class="code" data-field="base-code">{{ session.labels[key].baseCode }}</span>
                <small>{{ session.labels[key].baseName }}</small>
              </td>
              <td>
                <span class="code" data-field="store-code">{{ session.labels[key].storeCode }}</span>
                <small>
                  {{ session.labels[key].storeName }}
                  <template v-if="!session.labels[key].storeTouched"> · 本店没动这张</template>
                </small>
              </td>
              <td>
                <span class="code" data-field="returned-code">{{ session.labels[key].returnedCode }}</span>
                <small>{{ session.labels[key].returnedName }}</small>
              </td>
              <td>
                <span class="code" data-field="current-code" :data-current-code="session.labels[key].currentCode">{{ session.labels[key].currentCode }}</span>
                <small>{{ session.labels[key].currentName }}</small>
              </td>
              <td>
                <span v-if="key === 'bing'" class="merge-badge" data-tone="warn" data-testid="c-pending-badge">双名待裁定</span>
                <span v-else-if="swap.status === 'done'" class="merge-badge" data-tone="good">新码已落定</span>
                <span v-else-if="swap.status === 'running'" class="merge-badge" data-tone="danger">同码检查点</span>
                <span v-else class="merge-badge" data-tone="neutral">待换码</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="merge-c-names" data-testid="c-name-hold">
      <h3>丙的两个名字都留到裁定</h3>
      <div class="c-name-grid">
        <div class="c-name-card" data-c-name-side="store" data-testid="c-name-store">
          <span class="merge-badge" data-tone="warn">本店新名 · 留存</span>
          <strong>「{{ session.labels.bing.storeName }}」</strong>
          <p>本店侧起的叫法。店长回来裁定前不选定、不覆盖，也不写入唯一版本。</p>
        </div>
        <div class="c-name-card" data-c-name-side="returned" data-testid="c-name-returned">
          <span class="merge-badge" data-tone="warn">离线回传新名 · 留存</span>
          <strong>「{{ session.labels.bing.returnedName }}」</strong>
          <p>离线改稿侧起的叫法，与本店不同；两个名字一并保留到裁定。</p>
        </div>
      </div>
      <AppButton class="locked-button" disabled data-testid="c-adjudication-locked">店长裁定入口（待店长回来）</AppButton>
    </div>

    <div class="merge-actions">
      <h3>甲乙换码作业</h3>
      <ol class="swap-legs" aria-label="换码腿台账">
        <li v-for="leg in swap.legOrder" :key="leg" :data-leg="leg" :data-done="String(swap.legs[leg])">
          <span class="leg-state" :class="{ done: swap.legs[leg] }">{{ swap.legs[leg] ? '已落盘' : '待落盘' }}</span>
          <span>{{ leg === 'setJia' ? `甲条码 → 目标码 ${swap.targetCodes.jia}` : `乙条码 → 目标码 ${swap.targetCodes.yi}` }}</span>
        </li>
      </ol>
      <p class="retry-rule">重试口径：中断后重试只补未落盘的腿，已换的码不重复调换；全部完成后再执行也是幂等空操作。</p>
      <div class="actions">
        <template v-if="swap.status === 'idle'">
          <AppButton primary :disabled="!roleEditable" data-testid="merge-run" @click="call(workspace.mergeRun)">
            合并回传稿：执行甲乙换码
          </AppButton>
          <AppButton :disabled="!roleEditable" data-testid="merge-drill" @click="call(workspace.mergeDrillInterrupt)">
            演练中断：停在同码检查点
          </AppButton>
        </template>
        <template v-else-if="swap.status === 'running'">
          <AppButton primary :disabled="!roleEditable" data-testid="merge-retry" @click="call(workspace.mergeRetry)">
            中断后重试 · 续换未完成腿
          </AppButton>
          <span class="muted">已完成的换码腿保留台账标记，不会再次调换。</span>
        </template>
        <template v-else>
          <AppButton :disabled="!roleEditable" data-testid="merge-rerun" @click="call(workspace.mergeRun)">
            再次执行（幂等校验）
          </AppButton>
          <RouterLink class="app-link" :to="proofLink" data-testid="goto-proof">
            在点阵校样核对甲乙新码 →
          </RouterLink>
        </template>
        <span v-if="!roleEditable" class="muted">当前身份无权合并，请切换到「录入员」。</span>
      </div>
      <p v-if="error" class="feedback" role="alert" data-testid="merge-error">{{ error }}</p>
      <p v-if="notice" class="merge-notice" role="status" data-testid="merge-notice">{{ notice }}</p>
    </div>

    <div class="merge-ledger">
      <h3>合并与换码台账</h3>
      <ul class="event-list" data-testid="merge-ledger">
        <li v-for="evt in [...session.events].reverse()" :key="evt.id" :data-event-kind="evt.kind">
          <span class="merge-badge" :data-tone="eventTone(evt.kind)">{{ eventLabel(evt.kind) }}</span>
          <span class="event-text">{{ evt.text }}</span>
        </li>
      </ul>
    </div>
  </section>
</template>
