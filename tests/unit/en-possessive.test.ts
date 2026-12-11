// English possessives after a filled-in value (shared/src/en-possessive.ts): "James' computer", never "James's", in
// the web app's texts, the server's and the person-folder label; other names, other languages and acronyms as they were.
import { expect, test } from 'bun:test'
import { enPossessive, possessive } from '@mycel/shared/en-possessive'
import { sharedOwnFolderLine } from '../../server/src/chat/prompt'
import { personFolderLabel } from '@mycel/shared'
import { tr } from '../../server/src/chat/i18n'
import { translate } from '../../web/src/i18n'

test('a value that ends in s takes an apostrophe only; others, upper-case acronyms and the text\'s own words keep "\'s"', () => {
  expect(enPossessive("Ran on {name}'s computer", { name: 'James' })).toBe("Ran on {name}' computer")
  expect(enPossessive("Ran on {name}'s computer", { name: 'Bob' })).toBe("Ran on {name}'s computer")
  expect(enPossessive("{who}’s request", { who: 'Carlos' })).toBe('{who}’ request')
  expect(enPossessive("{name}'s page", { name: 'AWS' })).toBe("{name}'s page")
  expect(enPossessive("It's {owner}'s file", { owner: 'Jess' })).toBe("It's {owner}' file")
  // "'s" followed by more letters is another word ("{name}'set" never happens, but stays)
  expect(enPossessive("{name}'sx", { name: 'James' })).toBe("{name}'sx")
  expect(enPossessive("{name}'s file", {})).toBe("{name}'s file")
  // a value with a space after its s is left as it is: never "Chris ' folder"
  expect(enPossessive("{name}'s folder", { name: 'Chris ' })).toBe("{name}'s folder")
  expect(possessive('James')).toBe("James'")
  expect(possessive('Bob')).toBe("Bob's")
  expect(possessive('AWS')).toBe("AWS's")
  expect(sharedOwnFolderLine('James', 'en')).toContain("call James' own folder")
})

test('the web app, the server and the folder label', () => {
  expect(translate('en', 'members.resetTitle', { name: 'James' })).toBe("Reset James' password")
  expect(translate('en', 'members.resetTitle', { name: 'Bob Lee' })).toBe("Reset Bob Lee's password")
  expect(translate('ko', 'members.resetTitle', { name: 'James' })).not.toContain("James'")
  expect(tr('terminalRanOn', 'en', { name: 'Chris' })).toBe("Ran on Chris' computer")
  expect(tr('terminalRanOn', 'en', { name: 'Mina' })).toBe("Ran on Mina's computer")
  expect(personFolderLabel('James', 'en')).toBe("James' folder")
  expect(personFolderLabel('Mina', 'en')).toBe("Mina's folder")
  expect(personFolderLabel('James', 'ko')).toBe('James 님 폴더')
})
