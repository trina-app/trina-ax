// The folder the app saves artifacts in keeps its name on disk ("Artifacts") and shows in the viewer's language in My
// files and in a project's folder, as the app's other folders do (shared/src/folder-labels.ts ARTIFACTS_LABEL; QA: the
// Korean screen showed "Artifacts").
import { expect, test } from 'bun:test'
import { ARTIFACTS_DIR, ARTIFACTS_LABEL, folderLabel, ownFolderLabel } from '@mycel/shared'
import { folderWords } from '../../src/lib/folderLabels'
import { DICTS } from '../../src/i18n'

test('My files › Artifacts and a project\'s Artifacts in the viewer\'s language; the disk name and other folders as they are', () => {
  expect(ARTIFACTS_DIR).toBe('Artifacts')
  const ko = folderWords('ko', 'olga')
  expect(ko.name('users/olga/Artifacts', 'Artifacts')).toBe('아티팩트')
  expect(ko.path('users/olga/Artifacts', ' › ')).toBe(`${ownFolderLabel('ko')} › 아티팩트`)
  expect(ko.crumbs('projects/launch/Artifacts').at(-1)).toEqual({ name: '아티팩트', path: 'projects/launch/Artifacts' })
  expect(ko.name('users/olga/projects/plan/Artifacts', 'Artifacts')).toBe('아티팩트')
  for (const l of ['ja', 'zh', 'es', 'id'] as const) expect(folderLabel('users/olga/Artifacts', l, 'olga')).toBe(ARTIFACTS_LABEL[l])
  expect(folderLabel('users/olga/Artifacts', 'en', 'olga')).toBe('Artifacts')
  // someone else's folder, and a folder named so deeper down: its own name
  expect(folderLabel('users/bob/Artifacts', 'ko', 'olga')).toBeNull()
  expect(folderLabel('shared/Artifacts', 'ko', 'olga')).toBeNull()
  expect(folderLabel('projects/launch/docs/Artifacts', 'ko', 'olga')).toBeNull()
})

test('the copy notice names the folder as the Files list shows it, never the English disk name in another language', () => {
  for (const l of ['ko', 'ja', 'zh', 'es', 'id'] as const) {
    const d = DICTS[l] as Record<string, string>
    for (const k of ['artifactDoc.copyTip', 'artifactDoc.copied']) {
      expect(d[k]).not.toContain('Artifacts')
      expect(d[k]).toContain(ARTIFACTS_LABEL[l])
    }
  }
})
