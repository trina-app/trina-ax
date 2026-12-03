// Korean words inside another language's screen (QA audit 12-02 #67: a Korean message on an English screen broke as
// "부탁드|려요"): the class that keeps Korean words whole (word-break: keep-all) for text that has Hangul and no Chinese
// or Japanese characters (those need breaks between characters, which keep-all would take away). index.css does the
// same for the whole page on a Korean screen. Long runs still wrap where the container sets overflow-wrap.
const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/
const HAN_KANA = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/

export const koreanKeep = (text: string | null | undefined): string | undefined => (text && HANGUL.test(text) && !HAN_KANA.test(text) ? 'break-keep' : undefined)
