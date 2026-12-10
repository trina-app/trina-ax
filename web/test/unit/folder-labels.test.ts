// The team's top folders in words on screen (docs/DECISIONS.md "Team folder basics"; src/lib/folderLabels.ts over
// shared/src/folder-labels.ts): rows and breadcrumbs by their word, paths with their top folder in words, the person's
// own folder as 내 폴더; anything else as it is.
import { describe, expect, test } from 'bun:test'
import { ownFolderLabel, setOwnFolderWord } from '@mycel/shared'
import { folderWords, topFoldersFirst } from '../../src/lib/folderLabels'

describe('folder words', () => {
  const ko = folderWords('ko', 'olga')
  test('a row or a breadcrumb: the top folders and the own folder by their words, the rest by its name', () => {
    // projects/ by the name 파일's places give it (QA 12-03 #29)
    expect(['shared', 'groups', 'projects', 'skills', 'users'].map((p) => ko.name(p, p))).toEqual(['전사 공유', '부서', '프로젝트 폴더', '팀 스킬', '개인'])
    expect(ko.name('users/olga', 'olga')).toBe('내 폴더')
    expect(ko.name('users/bob', 'bob')).toBe('bob')
    expect(ko.name('groups/영업', '영업')).toBe('영업')
    expect(ko.name('shared/양식', '양식')).toBe('양식')
    expect(ko.name('docs', 'docs')).toBe('docs')
    expect(folderWords('en', 'olga').name('shared', 'shared')).toBe('Company-wide')
    expect(folderWords('ja', null).name('users/olga', 'olga')).toBe('olga')
  })
  test('a path: its top folder in words, the rest as it is; the team root stays empty', () => {
    expect(ko.path('shared/양식')).toBe('전사 공유/양식')
    expect(ko.path('users/olga/메모.md')).toBe('내 폴더/메모.md')
    expect(ko.path('groups/영업/견적서', ' › ')).toBe('부서 › 영업 › 견적서')
    expect(ko.path('marketing/plan.md')).toBe('marketing/plan.md')
    expect(ko.path('')).toBe('')
  })
})

describe('the team root in a fixed order', () => {
  const folder = (path: string) => ({ path, type: 'folder' as const })
  const file = (path: string) => ({ path, type: 'file' as const })
  // the server's order: folders first, by name, then files
  const root = [folder('docs'), folder('groups'), folder('marketing'), folder('projects'), folder('shared'), folder('skills'), folder('users'), file('readme.md')]
  test('at the root: 전사 공유, 부서, 프로젝트, 팀 스킬, 개인 first, then the rest as the server listed it', () => {
    expect(topFoldersFirst(root, '').map((e) => e.path)).toEqual(['shared', 'groups', 'projects', 'skills', 'users', 'docs', 'marketing', 'readme.md'])
    // the words on screen in that order
    const ko = folderWords('ko', 'olga')
    expect(topFoldersFirst(root, '').slice(0, 5).map((e) => ko.name(e.path, e.path))).toEqual(['전사 공유', '부서', '프로젝트 폴더', '팀 스킬', '개인'])
    // only the ones that are there (a member sees fewer), never a file of the same name
    expect(topFoldersFirst([folder('a'), folder('skills'), folder('shared'), file('users')], '').map((e) => e.path)).toEqual(['shared', 'skills', 'a', 'users'])
  })
  test('a deeper folder keeps the server\'s order, and nothing to move gives the same list', () => {
    const deep = [folder('shared/b'), folder('shared/a'), file('shared/x.md')]
    expect(topFoldersFirst(deep, 'shared')).toBe(deep)
    const plain = [folder('docs'), file('a.md')]
    expect(topFoldersFirst(plain, '')).toBe(plain)
    // folders named like top folders deeper down are ordinary folders there
    const inner = [folder('groups/shared'), folder('groups/users')]
    expect(topFoldersFirst(inner, 'groups')).toBe(inner)
  })
})

describe('the own folder with the new navigation (decision Q4)', () => {
  test('"내 파일" while the word is files (set at start by the web and the server), "내 폴더" otherwise, in every language', () => {
    try {
      setOwnFolderWord('files')
      expect(folderWords('ko', 'olga').name('users/olga', 'olga')).toBe('내 파일')
      expect(folderWords('ko', 'olga').path('users/olga/메모.md')).toBe('내 파일/메모.md')
      expect(['en', 'id', 'ja', 'es'].map((l) => ownFolderLabel(l as 'en'))).toEqual(['My files', 'File saya', '自分のファイル', 'Mis archivos'])
    } finally {
      setOwnFolderWord('folder')
    }
    expect(folderWords('ko', 'olga').name('users/olga', 'olga')).toBe('내 폴더')
  })
})

describe('one name per place in the Files breadcrumb (nav UX review S5)', () => {
  test('개인 is left out before 내 파일; my own "projects" is 프로젝트 폴더 (as the team\'s); others\' folders and no user keep their names', () => {
    try {
      setOwnFolderWord('files')
      const w = folderWords('ko', 'olga')
      expect(w.crumbs('users/olga/projects/런칭')).toEqual([
        { name: '내 파일', path: 'users/olga' },
        { name: '프로젝트 폴더', path: 'users/olga/projects' },
        { name: '런칭', path: 'users/olga/projects/런칭' },
      ])
      expect(w.name('users/olga/projects', 'projects')).toBe('프로젝트 폴더')
      expect(w.path('users/olga/projects/런칭', ' › ')).toBe('내 파일 › 프로젝트 폴더 › 런칭')
      // the team's projects/ in a whole path too (a toast's "moved to …"), as 파일's places name it (QA 12-03 #29)
      expect(w.path('projects/런칭/견적.md', ' › ')).toBe('프로젝트 폴더 › 런칭 › 견적.md')
      // someone else's folder: 개인 stays, their "projects" is their folder's own name
      expect(w.crumbs('users/ben/projects').map((c) => c.name)).toEqual(['개인', 'ben', 'projects'])
      expect(w.crumbs('projects/런칭').map((c) => c.name)).toEqual(['프로젝트 폴더', '런칭'])
      expect(folderWords('en', null).crumbs('users/olga/projects').map((c) => c.name)).toEqual(['Personal', 'olga', 'projects'])
      expect(w.crumbs('')).toEqual([])
    } finally {
      setOwnFolderWord('folder')
    }
  })
})
