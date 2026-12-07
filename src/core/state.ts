import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { readState, writeState } from './storage'
import { evaluate } from '../domain/analysis'
import { validateFields } from './validation'
import {
  applySwapLeg,
  beginSwap,
  createMergeSession,
  mergeItems,
  proofBlockedMap,
  resumeSwap,
  runSwap,
  type MergeSession,
} from './merge'
import type { Item, Parameters, Role, Snapshot, State } from './types'

export type MergeActionResult = { error: string; notice: string }

export function createWorkspace() {
  const stored = readState()
  const merge: MergeSession = stored?.merge ?? createMergeSession()
  let current: State = stored
    ? { ...stored, merge, items: reconcileMergeItems(stored.items, merge) }
    : {
        items: [...structuredClone(seedRecords), ...mergeItems(merge)],
        runs: [],
        handoffs: [],
        role: 'operator',
        merge,
      }
  const observers = new Set<() => void>()

  function reconcileMergeItems(items: Item[], session: MergeSession): Item[] {
    const synced = mergeItems(session)
    const ids = new Set(synced.map(item => item.id))
    return [...items.filter(item => !ids.has(item.id)), ...synced]
  }

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  /** 提交合并台账，并把甲乙当前条码同步到底稿记录，保证两页口径一致。 */
  function commitMerge(nextMerge: MergeSession) {
    return commit({ ...current, merge: nextMerge, items: reconcileMergeItems(current.items, nextMerge) })
  }

  function requireOperator(): string {
    return current.role === 'operator' ? '' : '合并回传稿属于底稿录入操作，请先切换到「录入员」身份。'
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      // 硬性口径：换码途中的同码签不得进入校样（Workbench 复选框同时锁定）。
      const blocked = proofBlockedMap(current.merge)
      const blockedSelected = selected.filter(id => blocked.has(id))
      if (blockedSelected.length) {
        const block = blocked.get(blockedSelected[0])
        return block ? block.reason : '换码途中的同码签不能进入校样，请先完成中断重试。'
      }
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run: Snapshot = {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          scenario,
          parameters: { ...parameters },
          inputs: items.map(item => item.name + ' · ' + item.id),
          result: evaluate(items, parameters),
        }
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },
    /** 主合并：一次性完成甲乙互换的两条腿。已完成时为幂等空操作。 */
    mergeRun(): MergeActionResult {
      const roleError = requireOperator()
      if (roleError) return { error: roleError, notice: '' }
      if (current.merge.swap.status === 'done') {
        return { error: '', notice: '甲乙换码此前已完成，本次执行未重复调换任何条码。' }
      }
      const error = commitMerge(runSwap(current.merge))
      return error
        ? { error, notice: '' }
        : { error: '', notice: '合并完成：甲乙已按回传映射互换条码，V-AB 换码版现在可用于今晚核对。' }
    },
    /** 演练中断：开始作业并只落第一腿，持久化「甲乙同码」检查点。 */
    mergeDrillInterrupt(): MergeActionResult {
      const roleError = requireOperator()
      if (roleError) return { error: roleError, notice: '' }
      const status = current.merge.swap.status
      if (status === 'done') return { error: '', notice: '甲乙换码已完成，同码检查点已通过，无需再模拟中断。' }
      if (status === 'running') return { error: '', notice: '当前正停在同码检查点（中断态），可直接执行「中断后重试」续换。' }
      let next = beginSwap(current.merge)
      next = applySwapLeg(next)
      const error = commitMerge(next)
      return error
        ? { error, notice: '' }
        : { error: '', notice: '已模拟中断：第一腿落盘后甲乙当前同码，两张签已锁定，不能进入校样。' }
    },
    /** 中断后重试：依据台账只补未落盘的腿，已换的码不重复调换。 */
    mergeRetry(): MergeActionResult {
      const roleError = requireOperator()
      if (roleError) return { error: roleError, notice: '' }
      if (current.merge.swap.status === 'done') {
        return { error: '', notice: '换码已全部完成；已换的码保持原样，不重复调换。' }
      }
      const error = commitMerge(resumeSwap(current.merge))
      return error
        ? { error, notice: '' }
        : { error: '', notice: '中断恢复完成：仅补落未完成的换码腿，已换的码没有重复调换；甲乙新码互不相同。' }
    },
  }
}

export const workspace = createWorkspace()
