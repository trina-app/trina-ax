// The folder sync's words for people: the line in Admin › System › Diagnostics (system/ops.ts), shown when the server
// has no usable git (sync off) or a git below 2.43 (sync on; its version is stated), and the step line of a text
// conflict no one combined in 24 h (pending.ts).
type T = Record<'ko' | 'en' | 'id' | 'ja' | 'es' | 'zh', string>

export const SYNC_TEXT = {
  label: { ko: '프로젝트 동기화', en: 'Project sync', id: 'Sinkronisasi proyek', ja: 'プロジェクトの同期', es: 'Sincronización de proyectos', zh: '项目同步' } as T,
  missing: {
    ko: '프로젝트 동기화에는 서버의 git이 필요해요. 복구를 실행해 주세요. 그때까지 동기화는 꺼져 있고, 다른 기능은 그대로 돼요.',
    en: 'Project sync needs git on the server; run repair. Until then the sync is off. Nothing else stops.',
    id: 'Sinkronisasi proyek memerlukan git di server; jalankan perbaikan. Sampai saat itu sinkronisasi mati. Fitur lain tetap berjalan.',
    ja: 'プロジェクトの同期にはサーバーの git が必要です。修復を実行してください。それまで同期はオフで、ほかの機能はそのまま使えます。',
    es: 'La sincronización de proyectos necesita git en el servidor; ejecute la reparación. Hasta entonces la sincronización está desactivada. Lo demás sigue funcionando.',
    zh: '项目同步需要服务器上的 git，请运行修复。在此之前同步处于关闭状态，其他功能照常使用。',
  } as T,
  old: (v: string): T => ({
    ko: `서버의 git(${v})이 너무 오래돼서 프로젝트 동기화가 꺼져 있어요. 복구를 실행해 주세요.`,
    en: `The server's git (${v}) is too old, so project sync is off. Run repair.`,
    id: `Git di server (${v}) terlalu lama, jadi sinkronisasi proyek mati. Jalankan perbaikan.`,
    ja: `サーバーの git（${v}）が古いため、プロジェクトの同期はオフです。修復を実行してください。`,
    es: `El git del servidor (${v}) es demasiado antiguo, así que la sincronización de proyectos está desactivada. Ejecute la reparación.`,
    zh: `服务器上的 git（${v}）太旧，所以项目同步已关闭。请运行修复。`,
  }),
  version: (v: string): T => ({
    ko: `프로젝트 동기화가 켜져 있어요(git ${v}). git 2.43 이상이면 보호가 하나 더 늘어요.`,
    en: `Project sync is on (git ${v}). Git 2.43 or newer adds one more protection.`,
    id: `Sinkronisasi proyek aktif (git ${v}). Git 2.43 atau lebih baru menambah satu perlindungan lagi.`,
    ja: `プロジェクトの同期はオンです（git ${v}）。git 2.43 以降では保護がもう一つ増えます。`,
    es: `La sincronización de proyectos está activada (git ${v}). Git 2.43 o posterior añade una protección más.`,
    zh: `项目同步已开启（git ${v}）。git 2.43 或更新版本会多一层保护。`,
  }),
}

export type SyncLocale = 'ko' | 'en' | 'id' | 'ja' | 'es' | 'zh'
/** The step line in the six languages (the turn person's language, as the server's other step notices) */
export const SYNC_LINE: Record<'kept' | 'back' | 'plain' | 'former', Record<SyncLocale, string>> = {
  kept: {
    en: "{person}'s changes to {file} are kept as {copy}.",
    ko: '{person}님이 {file}에서 바꾼 내용은 {copy}에 따로 남겼어요.',
    id: 'Perubahan {person} pada {file} disimpan sebagai {copy}.',
    ja: '{person}さんによる{file}の変更は{copy}として残しました。',
    es: 'Los cambios de {person} en {file} se guardan como {copy}.',
    zh: '{person}对{file}的修改已另存为{copy}。',
  },
  back: {
    en: "{person}'s version of {file} is back in the folder.",
    ko: '{file}: {person}님이 바꾼 내용을 폴더에 다시 넣었어요.',
    id: 'Versi {person} dari {file} dikembalikan ke folder.',
    ja: '{file}は{person}さんの版をフォルダーに戻しました。',
    es: 'La versión de {person} de {file} está de nuevo en la carpeta.',
    zh: '{file}已按{person}的版本放回文件夹。',
  },
  plain: {
    en: 'Changes from a computer are kept as a conflict copy.',
    ko: '컴퓨터에서 바꾼 내용을 충돌 사본으로 남겼어요.',
    id: 'Perubahan dari komputer disimpan sebagai salinan konflik.',
    ja: 'コンピューターでの変更を競合コピーとして残しました。',
    es: 'Los cambios de un equipo se guardan como copia en conflicto.',
    zh: '来自电脑的修改已另存为冲突副本。',
  },
  former: { en: 'Former member', ko: '이전 멤버', id: 'Mantan anggota', ja: '以前のメンバー', es: 'Antiguo miembro', zh: '前成员' },
}
