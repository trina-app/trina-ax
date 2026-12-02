// Groups: name, description, members. Folder rules can name a group; deleting a group removes its rules too, and
// switches off the team AI connections only it may use (the confirmation names them).
// Laid out like Members (and the Claude Console): title with the count, one line, New group, a search box, then quiet
// rows (name · members · "…"); Edit and Delete are in the row's "…". The members column starts with their faces
// (FaceStack: at most 3 and "+N"), then the count and the names in words. A phone (below 768 px) has one compact row per
// group (components/CompactRow.tsx): the name, "N members" on the right and "…", the description under it only when
// there is one; the row opens the group's own page (/admin/groups/<id>, adminScreens.ts): its line, its members, Edit
// and Delete (docs/DECISIONS.md "Admin and Settings on phones"). New group is the phone bar's + there (barActions.tsx;
// QA TC-377), and the search takes the row.
// Who may change team skills is on the Team skills page (SkillManagers.tsx), not here: a group's own skills are its
// members' anyway (docs/DECISIONS.md "Group skills").
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import type { AdminGroup as Group, User } from '@mycel/shared/api'
import { api, API } from '../../lib/api'
import { useLocale, useT } from '../../i18n'
import { Button, Field, Modal, confirmDialog, inputCls, useMediaQuery } from '../../components/ui'
import { CompactRow } from '../../components/CompactRow'
import { FaceStack, FACES_SHOWN } from '../../components/FaceStack'
import { useFaceOf } from '../../store/people'
import { useMeStrict } from '../../store/session'
import { AdminPageHeader, CountBadge, Loadable, SearchBox, matches, useAction, useActionOk, useFocusAfterRemove, useLoad } from './common'
import { MemberMenu } from './RowMenu'
import { connectionsOnlyFor, loadConnections } from './ai-assignees'
import { PhoneListGroup, PhoneListRow } from '../../components/phone/PhoneList'
import { useAdminBar, useUpTo } from './phoneBar'
import { AdminBarActions, BarAdd } from './barActions'
import { confirmOriginKept } from './originKept'
import { useAdminGroups, useAdminUsers } from '../../store/adminPeople'

export default function Groups() {
  const t = useT()
  const locale = useLocale()
  const actOk = useActionOk()
  const groups = useAdminGroups()
  const users = useAdminUsers()
  const connections = useLoad(loadConnections)
  const [editing, setEditing] = useState<Group | 'new' | null>(null)
  const [query, setQuery] = useState('')
  const q = query.trim().toLocaleLowerCase(locale)
  const focus = useFocusAfterRemove(groups.data, () => document.querySelector<HTMLElement>('[data-testid="group-new"]'))
  const name = (id: string) => users.data?.find((u) => u.id === id)?.name ?? id
  const faceOf = useFaceOf()
  const phone = useMediaQuery('(max-width: 767.98px)')
  const remove = async (g: Group) => {
    // AI connections only this group may use are switched off by the delete (never given to the whole team): named here
    const off = connectionsOnlyFor(connections.data, { subjectType: 'group', subjectId: g.id })
    // its folder stays, for admins only from now on, with what is in it (QA audit 12-02 B2: the dialog said nothing of
    // it while its members lost it at once); a count of its first level when it can be read in time
    const folder = g.folder ? await folderLine(g.folder) : null
    const body = (
      <>
        <p>{t('groups.deleteBody')}</p>
        {folder && <p className="mt-2" data-testid="group-delete-folder">{folder}</p>}
        {off.length > 0 && <p className="mt-2" data-testid="group-delete-ai-off">{t('groups.deleteAiOff', { names: off.join(', ') })}</p>}
      </>
    )
    if (!(await confirmDialog({ title: t('groups.deleteTitle', { name: g.name }), body, confirm: t('common.delete'), danger: true }))) return
    // people the folder conversion added by name keep that access without the group: said with the delete
    if (!(await confirmOriginKept(g.memberIds.map((userId) => ({ userId, groupId: g.id })), { title: t('groups.originTitle'), show: t('groups.originShow'), close: t('common.close') }))) return
    if (!(await actOk(() => api.call(API.deleteGroup, { params: { id: g.id } })))) return
    focus.removed(groups.data?.findIndex((x) => x.id === g.id) ?? 0)
    if (off.length) void connections.reload()
    await groups.reload()
  }
  /** "The folder “Sales” and the 12 items in it stay, but after this only admins can open it. …" (the count left out
   * when the folder can't be read) */
  const folderLine = async (folderPath: string): Promise<string> => {
    const folder = folderPath.slice(folderPath.lastIndexOf('/') + 1)
    try {
      const r = await api.call(API.tree, { query: { path: folderPath } })
      const n = r.entries.length
      if (n > 0 && !r.nextCursor) return t('groups.deleteFolderItems', { folder, n })
    } catch { /* the line without the count */ }
    return t('groups.deleteFolder', { folder })
  }
  // a phone: a group's own page, pushed from its row
  const sub = useParams().sub
  const navigate = useNavigate()
  const upTo = useUpTo()
  const group = phone && sub ? groups.data?.find((g) => g.id === sub) : undefined
  const gone = phone && !!sub && !!groups.data && !group
  useEffect(() => { if (gone) upTo('/admin/groups') }, [gone]) // eslint-disable-line react-hooks/exhaustive-deps
  useAdminBar(group?.name ?? null)
  if (group)
    return (
      <>
        <div className="-mx-4" data-testid="group-page">
          <div className="px-4">
            <h2 className="text-title font-semibold break-words text-ink">{group.name}</h2>
            {group.description && <p className="mt-0.5 text-sm text-muted">{group.description}</p>}
          </div>
          <PhoneListGroup title={`${t('groups.members')} · ${t('groups.memberCount', { n: group.memberIds.length })}`} labelId="group-page-members" testId="group-page-members">
            {group.memberIds.length
              ? group.memberIds.map((id) => <PhoneListRow key={id} title={name(id)} />)
              : <PhoneListRow title={<span className="text-faint">{t('groups.noMembers')}</span>} />}
          </PhoneListGroup>
          <PhoneListGroup>
            <PhoneListRow icon={<Pencil size={14} aria-hidden />} title={t('common.edit')} onClick={() => setEditing(group)} testId="group-edit" />
            <PhoneListRow icon={<Trash2 size={14} aria-hidden />} title={<span className="text-danger">{t('common.delete')}</span>} onClick={() => void remove(group)} testId="group-delete" />
          </PhoneListGroup>
        </div>
        {editing && (
          <GroupForm group={editing === 'new' ? null : editing} users={users.data ?? []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void groups.reload() }} />
        )}
      </>
    )
  return (
    <>
      <AdminPageHeader
        title={
          <>
            {t('admin.groups')}
            <CountBadge n={groups.data?.length} testId="groups-count" />
          </>
        }
        desc={t('groups.desc')}
        testId="groups-header"
        actions={phone ? undefined : (
          <Button size="sm" variant="primary" onClick={() => setEditing('new')} data-testid="group-new">
            <Plus size={14} aria-hidden /> {t('groups.new')}
          </Button>
        )}
        controls={<SearchBox value={query} onChange={setQuery} label={t('groups.search')} testId="group-search" className={phone ? 'w-full' : 'sm:w-80'} />}
      />
      {phone && (
        <AdminBarActions>
          <BarAdd label={t('groups.new')} onClick={() => setEditing('new')} testId="group-new" />
        </AdminBarActions>
      )}
      <section className="mb-8" aria-label={t('admin.groups')} ref={focus.box}>
        <Loadable state={groups}>
          {(all) => {
            if (!all.length) return <p className="border-y border-line py-6 text-sm text-faint">{t('groups.none')}</p>
            const list = all.filter((g) => matches(q, locale, g.name, g.description))
            if (!list.length)
              return (
                <p className="border-y border-line py-6 text-sm text-faint" data-testid="groups-no-match">
                  {t('groups.noMatch')}
                </p>
              )
            const menu = (g: Group) => (
              <MemberMenu
                name={g.name}
                rowFocus
                items={[
                  { label: t('common.edit'), icon: <Pencil size={14} aria-hidden />, onSelect: () => setEditing(g), testId: 'group-edit' },
                  { label: t('common.delete'), icon: <Trash2 size={14} aria-hidden />, onSelect: () => void remove(g), danger: true, testId: 'group-delete' },
                ]}
              />
            )
            if (phone)
              return (
                <ul className="divide-y divide-line border-y border-line" data-testid="group-list">
                  {list.map((g) => (
                    <CompactRow
                      key={g.id}
                      onOpen={() => navigate(`/admin/groups/${g.id}`)}
                      testId="group-row"
                      title={g.name}
                      chip={<span className="px-2 text-sm text-muted tabular-nums" data-testid="group-member-count">{t('groups.memberCount', { n: g.memberIds.length })}</span>}
                      second={g.description && <span className="truncate">{g.description}</span>}
                      menu={menu(g)}
                    />
                  ))}
                </ul>
              )
            return (
              <>
                {/* the column names of the rows below (each row reads on its own, so this is for the eye only) */}
                <div aria-hidden className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.5fr)_2.5rem] gap-4 border-b border-line py-2.5 text-label font-medium text-muted">
                  <span>{t('auth.name')}</span>
                  <span>{t('groups.members')}</span>
                  <span />
                </div>
                <ul className="divide-y divide-line border-b border-line" data-testid="group-list">
                  {list.map((g) => (
                    <li key={g.id} className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.5fr)_2.5rem] items-center gap-x-4 gap-y-2 py-3.5 text-sm">
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-ink">{g.name}</span>
                        {g.description && <span className="block truncate text-xs text-faint">{g.description}</span>}
                      </span>
                      <span className="flex min-w-0 items-center gap-2.5 text-muted">
                        {/* a slot as wide as 3 faces and "+99", so the counts below each other line up */}
                        <span className="flex min-w-20 shrink-0">
                          {g.memberIds.length > 0 && (
                            <FaceStack people={g.memberIds.slice(0, FACES_SHOWN).map((id) => faceOf({ id, name: name(id) }))} count={g.memberIds.length} testId="group" />
                          )}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-label">{t('groups.memberCount', { n: g.memberIds.length })}</span>
                          <span className="block truncate text-xs text-faint">{g.memberIds.map(name).join(', ') || t('groups.noMembers')}</span>
                        </span>
                      </span>
                      <span className="flex justify-end">{menu(g)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )
          }}
        </Loadable>
      </section>
      {editing && (
        <GroupForm
          group={editing === 'new' ? null : editing}
          users={users.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            void groups.reload()
          }}
        />
      )}
    </>
  )
}

function GroupForm({ group, users, onClose, onSaved }: { group: Group | null; users: User[]; onClose: () => void; onSaved: () => void }) {
  const t = useT()
  const act = useAction()
  const [name, setName] = useState(group?.name ?? '')
  const [description, setDescription] = useState(group?.description ?? '')
  const [memberIds, setMemberIds] = useState<string[]>(group?.memberIds ?? [])
  const [busy, setBusy] = useState(false)
  // you first, so adding yourself is the first tick; the rest keep the team's order (by when they joined)
  const meId = useMeStrict().user.id
  // a disabled account is offered only while it is already in the group (to take it out): the server never adds one
  const people = [...users].filter((u) => (u.status === 'active' && u.role !== 'guest') || group?.memberIds.includes(u.id)).sort((a, b) => Number(b.id === meId) - Number(a.id === meId))
  const save = async () => {
    // people taken out of the group who keep folder access by name (added when folders changed): said before saving
    const leaving = group ? group.memberIds.filter((id) => !memberIds.includes(id)).map((userId) => ({ userId, groupId: group.id })) : []
    setBusy(true)
    if (!(await confirmOriginKept(leaving, { title: t('groups.originTitle'), show: t('groups.originShow'), close: t('common.close') }))) { setBusy(false); return }
    const body = { name: name.trim(), description: description.trim() || null, memberIds }
    const r = await act(() => (group ? api.call(API.updateGroup, { params: { id: group.id }, body }) : api.call(API.createGroup, { body })))
    setBusy(false)
    if (r) onSaved()
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={group ? t('groups.edit') : t('groups.new')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={busy} disabled={!name.trim()} onClick={save} data-testid="group-save">
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {/* a rename keeps the folder's name (its links, scheduled tasks and skills point at it): said while the name differs
            (docs/decisions/20261202-files-sharing-p1.md) */}
        <Field label={t('groups.name')} hint={group?.folder && name.trim() && name.trim() !== group.name ? t('groups.renameFolder', { folder: group.folder.slice(group.folder.lastIndexOf('/') + 1) }) : undefined}>
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} data-autofocus data-testid="group-name" />
        </Field>
        <Field label={t('groups.description')}>
          <input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
        </Field>
        <fieldset>
          <legend className="mb-1.5 text-label font-medium">{t('groups.members')}</legend>
          {/* S-118: a member moved out of a group loses its folder at once, also in a chat already open */}
          <p className="mb-1.5 text-xs text-faint" data-testid="group-access-note">{t('groups.accessNote')}</p>
          <div className="max-h-60 space-y-1 overflow-y-auto rounded-lg border border-line p-2">
            {people.map((u) => (
              <label key={u.id} className="flex items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-hover" data-testid="group-member">
                <input type="checkbox" checked={memberIds.includes(u.id)} onChange={(e) => setMemberIds(e.target.checked ? [...memberIds, u.id] : memberIds.filter((x) => x !== u.id))} />
                {u.name} <span className="text-xs text-faint">{u.username}</span>
                {u.id === meId && <span className="text-xs text-faint">· {t('groups.you')}</span>}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </Modal>
  )
}
