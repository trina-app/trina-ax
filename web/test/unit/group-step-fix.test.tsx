import { expect, test } from 'bun:test'
import type { StepFix } from '@mycel/shared/api'
import { fixText, fixLabel, fixDone } from '../../src/components/chat/StepFix'
import { translate } from '../../src/i18n'

for (const L of ['en', 'ko'] as const) test(`department admin request: open, done, no owner, gone (${L})`, () => {
  const t = ((k: string, v?: Record<string, unknown>) => translate(L, k as never, v as never)) as never
  const f: StepFix = { id: 'group-fix', kind: 'ask_admin', reason: 'group', file: 'Sales', owner: 'Dana', count: 1, people: ['Bob'], state: 'open' }
  expect(fixText(f, t)).toBe(L === 'en' ? "Only the owner and admins can make or change departments ('Sales'). This sends Dana a message from you." : "'Sales' 부서는 팀장과 관리자만 만들거나 바꿀 수 있어요. Dana 님에게 내 이름으로 메시지를 보내요.")
  expect(fixLabel(f, t)).toBe(translate(L, 'stepFix.askAdmin'))
  expect(fixDone({ ...f, state: 'done' }, t)).toBe(L === 'en' ? "Asked Dana about the department 'Sales'." : "Dana 님에게 'Sales' 부서를 부탁했어요.")
  expect(fixDone({ ...f, state: 'done', owner: undefined }, t)).toBe(L === 'en' ? "Asked the admins about the department 'Sales'." : "관리자에게 'Sales' 부서를 부탁했어요.")
  expect(fixText({ ...f, owner: undefined }, t)).toBe(translate(L, 'stepFix.groupOnlyAdmins', { file: 'Sales' } as never))
  expect(fixDone({ ...f, state: 'gone' }, t)).toBe(translate(L, 'stepFix.gone'))
})
