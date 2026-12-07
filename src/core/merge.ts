import type { Item } from './types'

/**
 * 离线回传合并：甲乙丙三张架签的版本标注与换码作业。
 *
 * 业务口径（题面规则）：
 * 1. 甲乙丙三张架签从同一版 V0 带走；回传时甲乙只互换条码，本店没有动这两张。
 * 2. 丙在本店与离线两侧各起了一个新名字，叫法不同；店长回来裁定前，两个名字都保留。
 * 3. 甲乙换码拆成两条腿逐腿落盘（甲→目标码、乙→目标码）。第一腿落盘后会出现
 *    甲乙同码的检查点；「换码途中的两张同码签」在该状态下不能进入点阵校样。
 * 4. 换码台账记录每条腿是否已落盘。中断后重试只补未完成的腿，已换的码不重复调换；
 *    全部完成后再次执行同一作业是幂等空操作，条码保持最终互换结果。
 */

export type MergeKey = 'jia' | 'yi' | 'bing'
export type PairKey = 'jia' | 'yi'
export type SwapLegId = 'setJia' | 'setYi'
export type SwapStatus = 'idle' | 'running' | 'done'
export type VersionTone = 'good' | 'warn' | 'neutral' | 'danger'
export type ProofState = 'ready' | 'blocked' | 'pending' | 'reference'
export type MergeEventKind = 'info' | 'leg' | 'hazard' | 'complete' | 'hold' | 'noop'

export const BASE_VERSION_ID = 'V0'
export const BASE_VERSION_LABEL = 'V0 · 甲乙丙共同底版（同一版带走）'
export const MERGE_GROUP = '架签'
export const MERGE_ITEM_IDS: Record<PairKey, string> = { jia: 'merge-jia', yi: 'merge-yi' }
export const MERGE_KEYS: MergeKey[] = ['jia', 'yi', 'bing']
export const PAIR_KEYS: PairKey[] = ['jia', 'yi']

export interface MergeLabel {
  key: MergeKey
  /** 签号称谓：甲 / 乙 / 丙 */
  mark: string
  /** 台账与底稿中展示的名称（甲乙名称两侧一致；丙裁定前沿用共同版原名作为基准） */
  name: string
  group: string
  /** 同步进「标签底稿」items 的固定记录 id；丙在名称裁定前不入底稿唯一记录 */
  itemId: string
  baseVersionId: string
  baseName: string
  /** 共同版 V0 上的条码 */
  baseCode: string
  /** 本店副本：名称与条码现状，以及本店是否改过 */
  storeName: string
  storeCode: string
  storeTouched: boolean
  /** 离线带走并回传的副本 */
  returnedName: string
  returnedCode: string
  returnedTouched: boolean
  /** 合并台账当前值：换码腿会更新 currentCode；丙的名称在裁定前不选定 */
  currentName: string
  currentCode: string
}

export interface SwapJournal {
  pair: [PairKey, PairKey]
  /** V0 共同版上甲乙各自的条码 */
  baseCodes: Record<PairKey, string>
  /** 回传确认的互换目标：甲拿乙的原码，乙拿甲的原码 */
  targetCodes: Record<PairKey, string>
  /** 每条腿的落盘标记（重试依据） */
  legs: Record<SwapLegId, boolean>
  legOrder: SwapLegId[]
  status: SwapStatus
  /** 实际落腿次数；每条腿至多一次，用于证明重试没有重复调换 */
  applications: number
  startedAt: string
  updatedAt: string
}

export interface MergeEvent {
  id: string
  at: string
  kind: MergeEventKind
  text: string
}

export interface MergeSession {
  schema: 1
  baseVersion: { id: string; label: string; takenAt: string }
  labels: Record<MergeKey, MergeLabel>
  swap: SwapJournal
  /** 丙的名称冲突：裁定前永远为 pending，两个候选名都保存在 labels.bing 中 */
  cNameDecision: null
  events: MergeEvent[]
  updatedAt: string
}

export interface VersionMark {
  id: string
  title: string
  /** 适用范围，如「仅甲、乙两张」 */
  audience: string
  tone: VersionTone
  /** 版本当前状态标注 */
  status: string
  detail: string
  /** 此刻是否可作为可用版本 */
  usableNow: boolean
  /** 与点阵校样的关系 */
  proof: ProofState
}

export interface DuplicateGroup {
  code: string
  keys: MergeKey[]
}

export interface ProofBlock {
  itemId: string
  key: PairKey
  code: string
  marks: string[]
  reason: string
}

const nowIso = () => new Date().toISOString()

function clone(session: MergeSession): MergeSession {
  return structuredClone(session)
}

function appendEvent(session: MergeSession, kind: MergeEventKind, text: string, at: string): void {
  session.events.push({ id: `merge-evt-${session.events.length + 1}`, at, kind, text })
}

/** 三张签在合并台账中的初始快照：回传稿已载入，换码尚未落腿。 */
export function createMergeSession(now: string = nowIso()): MergeSession {
  const labels: Record<MergeKey, MergeLabel> = {
    jia: {
      key: 'jia',
      mark: '甲',
      name: '甲架签',
      group: MERGE_GROUP,
      itemId: MERGE_ITEM_IDS.jia,
      baseVersionId: BASE_VERSION_ID,
      baseName: '甲架签',
      baseCode: 'JIA-1001',
      storeName: '甲架签',
      storeCode: 'JIA-1001',
      storeTouched: false,
      returnedName: '甲架签',
      returnedCode: 'YI-2201',
      returnedTouched: true,
      currentName: '甲架签',
      currentCode: 'JIA-1001',
    },
    yi: {
      key: 'yi',
      mark: '乙',
      name: '乙架签',
      group: MERGE_GROUP,
      itemId: MERGE_ITEM_IDS.yi,
      baseVersionId: BASE_VERSION_ID,
      baseName: '乙架签',
      baseCode: 'YI-2201',
      storeName: '乙架签',
      storeCode: 'YI-2201',
      storeTouched: false,
      returnedName: '乙架签',
      returnedCode: 'JIA-1001',
      returnedTouched: true,
      currentName: '乙架签',
      currentCode: 'YI-2201',
    },
    bing: {
      key: 'bing',
      mark: '丙',
      name: '丙架签',
      group: MERGE_GROUP,
      itemId: '',
      baseVersionId: BASE_VERSION_ID,
      baseName: '丙架签',
      baseCode: 'BING-3003',
      // 本店侧已起的新名字（底稿现状叫法）
      storeName: '端头陈列签',
      storeCode: 'BING-3003',
      storeTouched: true,
      // 离线侧另起的新名字，与本店不同
      returnedName: '端头展示签',
      returnedCode: 'BING-3003',
      returnedTouched: true,
      // 裁定前沿用共同版称谓做台账基准，不把任何一个新名写成唯一名称
      currentName: '丙架签',
      currentCode: 'BING-3003',
    },
  }

  const session: MergeSession = {
    schema: 1,
    baseVersion: { id: BASE_VERSION_ID, label: BASE_VERSION_LABEL, takenAt: '2026-12-01T09:00:00.000Z' },
    labels,
    swap: {
      pair: ['jia', 'yi'],
      baseCodes: { jia: labels.jia.baseCode, yi: labels.yi.baseCode },
      targetCodes: { jia: labels.yi.baseCode, yi: labels.jia.baseCode },
      legs: { setJia: false, setYi: false },
      legOrder: ['setJia', 'setYi'],
      status: 'idle',
      applications: 0,
      startedAt: '',
      updatedAt: now,
    },
    cNameDecision: null,
    events: [],
    updatedAt: now,
  }

  appendEvent(
    session,
    'info',
    '回传合并批次载入：甲乙丙三张架签同属 V0；甲乙回传只互换条码（甲目标 YI-2201、乙目标 JIA-1001），本店未动这两张。',
    now,
  )
  appendEvent(
    session,
    'hold',
    '丙在本店与离线两侧各起了一个新名字：「端头陈列签」与「端头展示签」，叫法不同；两个名字都保留，等待店长回来裁定。',
    now,
  )
  return session
}

/** 找出当前台账中条码重复的签组 —— 换码第一腿后的同码检查点由此识别。 */
export function duplicateCodeGroups(session: MergeSession): DuplicateGroup[] {
  const byCode = new Map<string, MergeKey[]>()
  for (const key of MERGE_KEYS) {
    const code = session.labels[key].currentCode.trim()
    if (!code) continue
    byCode.set(code, [...(byCode.get(code) ?? []), key])
  }
  return [...byCode.entries()]
    .filter(([, keys]) => keys.length > 1)
    .map(([code, keys]) => ({ code, keys }))
}

/** 当前因同码而被禁止进入校样的底稿记录（只覆盖已同步进 items 的甲乙）。 */
export function proofBlockedMap(session: MergeSession): Map<string, ProofBlock> {
  const blocked = new Map<string, ProofBlock>()
  for (const group of duplicateCodeGroups(session)) {
    const marks = group.keys.map(key => session.labels[key].mark)
    for (const key of group.keys) {
      if (key === 'bing') continue
      const pairKey = key as PairKey
      const otherMarks = marks.filter(mark => mark !== session.labels[key].mark)
      blocked.set(MERGE_ITEM_IDS[pairKey], {
        itemId: MERGE_ITEM_IDS[pairKey],
        key: pairKey,
        code: group.code,
        marks,
        reason: `换码途中${otherMarks.join('、')}与${session.labels[key].mark}同为 ${group.code}，两张同码签不能进入校样。`,
      })
    }
  }
  return blocked
}

export function proofBlockedItemIds(session: MergeSession): string[] {
  return [...proofBlockedMap(session).keys()]
}

/** 把甲乙台账当前值同步为「标签底稿」Item 记录（丙不生成唯一记录）。 */
export function mergeItems(session: MergeSession): Item[] {
  const specs: Record<PairKey, { width: number; margin: number; quiet: number; checksum: '无' | '含 Mod 43'; note: string }> = {
    jia: { width: 65, margin: 1, quiet: 3, checksum: '无', note: '与乙、丙同版 V0 带走；回传仅互换条码，名称、纸型与留边未改。' },
    yi: { width: 60, margin: 1.2, quiet: 3, checksum: '无', note: '与甲、丙同版 V0 带走；回传仅互换条码，名称、纸型与留边未改。' },
  }
  return PAIR_KEYS.map(key => {
    const label = session.labels[key]
    const spec = specs[key]
    return {
      id: MERGE_ITEM_IDS[key],
      name: label.currentName,
      group: MERGE_GROUP,
      values: {
        content: label.currentCode,
        width: spec.width,
        margin: spec.margin,
        quiet: spec.quiet,
        checksum: spec.checksum,
      },
      note: `${spec.note} 台账当前条码 ${label.currentCode}。`,
    } satisfies Item
  })
}

/** 开始换码作业（幂等：已完成则原样返回）。 */
export function beginSwap(session: MergeSession, now: string = nowIso()): MergeSession {
  if (session.swap.status === 'done') return session
  const next = clone(session)
  next.swap.status = 'running'
  if (!next.swap.startedAt) next.swap.startedAt = now
  next.swap.updatedAt = now
  next.updatedAt = now
  appendEvent(next, 'info', '开始甲乙条码互换：按回传映射逐腿落盘，台账记录每条腿，已落盘的腿不会再调一次。', now)
  return next
}

/**
 * 推进一条尚未落盘的换码腿。
 * 已全部落盘时调用只会收尾，不会再次调换；没有待办腿时原样返回。
 */
export function applySwapLeg(session: MergeSession, now: string = nowIso()): MergeSession {
  const job = session.swap
  if (job.status === 'done') return session
  const leg = job.legOrder.find(id => !job.legs[id])
  if (!leg) {
    const finished = clone(session)
    finished.swap.status = 'done'
    finished.swap.updatedAt = now
    finished.updatedAt = now
    return finished
  }

  const next = clone(session)
  const journal = next.swap
  journal.status = 'running'
  const key: PairKey = leg === 'setJia' ? 'jia' : 'yi'
  const from = next.labels[key].currentCode
  const to = journal.targetCodes[key]
  next.labels[key].currentCode = to
  journal.legs[leg] = true
  journal.applications += 1
  journal.updatedAt = now
  next.updatedAt = now

  appendEvent(
    next,
    'leg',
    `换码腿落盘 ${next.labels[key].mark}：条码 ${from} → ${to}（第 ${journal.applications}/2 腿，该腿只执行一次）。`,
    now,
  )

  const duplicate = duplicateCodeGroups(next).find(group => group.keys.includes('jia') || group.keys.includes('yi'))
  if (duplicate) {
    appendEvent(
      next,
      'hazard',
      `同码检查点：${duplicate.keys.map(k => next.labels[k].mark).join('、')} 当前同为 ${duplicate.code}；这两张同码签锁定，不能进入点阵校样。`,
      now,
    )
  }

  if (journal.legOrder.every(id => journal.legs[id])) {
    journal.status = 'done'
    appendEvent(
      next,
      'complete',
      `甲乙换码完成：甲=${journal.targetCodes.jia}（原乙码），乙=${journal.targetCodes.yi}（原甲码）；两码互异，V-AB 换码版可交排版员今晚核对。`,
      now,
    )
  }
  return next
}

/** 一次性跑完整套换码（主合并按钮使用）。 */
export function runSwap(session: MergeSession, now: string = nowIso()): MergeSession {
  if (session.swap.status === 'done') return session
  let next = beginSwap(session, now)
  let guard = 0
  while (next.swap.status === 'running' && guard < 4) {
    next = applySwapLeg(next, now)
    guard += 1
  }
  return next
}

/**
 * 中断后重试：从台账恢复。
 * - idle（从未开始）：走完整换码；
 * - running（停在某条腿之后，典型为第一腿同码检查点）：只补未落盘的腿；
 * - done：原样返回，已换的码不重复调换。
 */
export function resumeSwap(session: MergeSession, now: string = nowIso()): MergeSession {
  if (session.swap.status === 'done') return session
  if (session.swap.status === 'idle') return runSwap(session, now)
  let next = session
  let guard = 0
  while (next.swap.status === 'running' && guard < 4) {
    next = applySwapLeg(next, now)
    guard += 1
  }
  return next
}

/** 版本可用性标注：这是「请标明此时可用的版本」的唯一口径来源。 */
export function versionMarks(session: MergeSession): VersionMark[] {
  const { labels, swap } = session
  const hazard = duplicateCodeGroups(session).find(group => group.keys.includes('jia') || group.keys.includes('yi'))

  const ab: VersionMark =
    swap.status === 'done'
      ? {
          id: 'V-AB',
          title: 'V-AB · 甲乙换码版',
          audience: '仅甲、乙两张架签',
          tone: 'good',
          status: '可用 · 今晚核对版',
          detail: `换码两腿均已落盘且无同码残留：甲=${swap.targetCodes.jia}（原乙码），乙=${swap.targetCodes.yi}（原甲码）。排版员今晚可在点阵校样核对这两条新码。`,
          usableNow: true,
          proof: 'ready',
        }
      : swap.status === 'running'
        ? {
            id: 'V-AB',
            title: 'V-AB · 甲乙换码版',
            audience: '仅甲、乙两张架签',
            tone: 'danger',
            status: '换码途中 · 同码禁校样',
            detail: `作业停在检查点，${hazard ? `${hazard.keys.map(k => labels[k].mark).join('、')} 同为 ${hazard.code}` : '甲乙条码暂时相同'}；换码途中的两张同码签不能进入校样。请执行中断后重试，只补未完成的腿。`,
            usableNow: false,
            proof: 'blocked',
          }
        : {
            id: 'V-AB',
            title: 'V-AB · 甲乙换码版',
            audience: '仅甲、乙两张架签',
            tone: 'neutral',
            status: '待合并 · 执行后今晚可用',
            detail: `回传映射已确认且本店未动甲乙：甲将由 ${labels.jia.currentCode} 换为 ${swap.targetCodes.jia}，乙将由 ${labels.yi.currentCode} 换为 ${swap.targetCodes.yi}。完成两腿落盘后即成为今晚核对版。`,
            usableNow: false,
            proof: 'pending',
          }

  return [
    {
      id: BASE_VERSION_ID,
      title: `${BASE_VERSION_ID} · 共同底版`,
      audience: '甲、乙、丙 三张同版',
      tone: 'good',
      status: '可用 · 整套基准',
      detail: '三张架签从同一版带走的底稿版本；本次回传合并不改写 V0 基准数据，是整套核对与回退的共同参照。',
      usableNow: true,
      proof: 'reference',
    },
    ab,
    {
      id: 'V-ABC',
      title: 'V-ABC · 三张整套换版',
      audience: '甲、乙、丙 整套',
      tone: 'warn',
      status: '暂不可用 · 等丙名裁定',
      detail: '店里希望三张一起换版、方便整套核对；但丙在两侧的新名字叫法不同且尚未裁定，整套版本不能定稿。今晚可先核对 V-AB 的甲乙新码。',
      usableNow: false,
      proof: 'blocked',
    },
    {
      id: 'V-C-STORE',
      title: 'V-C · 丙（本店新名字）',
      audience: '仅丙 · 本店侧叫法',
      tone: 'warn',
      status: '待裁定 · 名字留存',
      detail: `本店给丙起的新名字是「${labels.bing.storeName}」；店长回来裁定前不选定、不覆盖，作为候选版本保留。`,
      usableNow: false,
      proof: 'pending',
    },
    {
      id: 'V-C-RETURNED',
      title: 'V-C · 丙（回传新名字）',
      audience: '仅丙 · 离线回传侧叫法',
      tone: 'warn',
      status: '待裁定 · 名字留存',
      detail: `离线回传给丙起的新名字是「${labels.bing.returnedName}」，与本店叫法不同；同样保留到店长裁定，两个名字都不丢弃。`,
      usableNow: false,
      proof: 'pending',
    },
  ]
}

export interface VersionAvailability {
  ready: VersionMark[]
  pending: VersionMark[]
  blocked: VersionMark[]
}

export function versionAvailability(session: MergeSession): VersionAvailability {
  const marks = versionMarks(session)
  return {
    ready: marks.filter(mark => mark.usableNow),
    pending: marks.filter(mark => mark.proof === 'pending'),
    blocked: marks.filter(mark => mark.proof === 'blocked'),
  }
}

/** 一句话回答「此时可用的版本」。 */
export function availabilityHeadline(session: MergeSession): string {
  if (session.swap.status === 'done') {
    return '此时可用的版本：V0 共同底版（整套基准）与 V-AB 甲乙换码版（今晚核对甲乙新码）；V-ABC 三张整套换版因丙的两个名字待裁定而暂不可用，丙的两个名字均留到裁定。'
  }
  if (session.swap.status === 'running') {
    return '此时 V-AB 处于换码途中检查点，甲乙同码的两张签不能进入校样，V-AB 暂不可用；V0 共同底版仍可用，V-ABC 待丙名裁定。中断后重试只补未完成的腿，已换的码不重复调换。'
  }
  return '此时可用的版本：V0 共同底版（甲乙丙同版基准）。执行甲乙换码合并后，V-AB 换码版即成为今晚可核对的版本；V-ABC 三张整套换版须等丙的名字裁定，丙的两个新名字都保留。'
}
