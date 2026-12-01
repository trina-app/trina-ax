// User-facing texts of the chat runtime (ko, en, id; English when a language is missing): answer errors, step labels
// (shared with the web app: shared/src/step-labels.ts), confirmation cards.
import { CHAT_ERROR_MESSAGES, PRODUCT_NAMED_AFTER_AI, type ApiErrorBody, type ChatErrorReason, type Locale } from '@mycel/shared/api'
import { STEP_TEXT } from '@mycel/shared'
import { fillPlurals } from '@mycel/shared/plural'
import { dropDoubleHonorifics } from '@mycel/shared/honorific'
import { KO_PARTICLE_PATTERN, koParticle } from '@mycel/shared/ko-particle'

/** a value, a closing quote or bracket after it, and a Korean particle mark (web/src/i18n format's PARTICLE_AFTER) */
const PARTICLE_AFTER = new RegExp(`\\{(\\w+)\\}(['"’”」』)\\]]?)(${KO_PARTICLE_PATTERN})`, 'g')

type T = Record<Locale, string>
const t = (ko: string, en: string, id: string, ja: string, es: string, zh: string): T => ({ ko, en, id, ja, es, zh })

export const TEXT = {
  scheduleLimit: t('개인 예약은 꺼진 예약을 포함해 최대 {n}개까지 보관할 수 있어요. 새 예약을 만들려면 기존 예약 하나를 삭제해 주세요.', 'You can keep up to {n} personal schedules, including paused schedules. Delete an existing schedule to create a new one.', 'Anda dapat menyimpan hingga {n} jadwal pribadi, termasuk jadwal yang dijeda. Hapus jadwal yang ada untuk membuat jadwal baru.', "一時停止中を含め、個人の予定は最大{n}件です。新しく作成するには既存の予定を削除してください。", "Puede tener hasta {n} programaciones personales, incluidas las pausadas. Elimine una existente para crear otra.", "个人定时任务最多可保留{n}个（包括已暂停的）。要新建，请先删除一个现有的定时任务。"),
  scheduleCompleted: t('이미 실행된 일회성 예약은 다시 켤 수 없어요. 새 예약을 만들어 주세요.', 'This one-time task has already run and cannot be resumed. Create a new schedule.', 'Tugas sekali jalan ini sudah dijalankan dan tidak dapat dilanjutkan. Buat jadwal baru.', "この1回限りのタスクは実行済みのため再開できません。新しい予定を作成してください。", "Esta tarea de una sola ejecución ya se ejecutó y no se puede reanudar. Cree una nueva programación.", "这个一次性任务已经运行过，无法再启用。请新建一个定时任务。"),
  scheduleExpired: t('실행 시각이 지난 일회성 예약은 켤 수 없어요. 새 예약을 만들어 주세요.', 'This one-time task has expired and cannot be resumed. Create a new schedule.', 'Waktu tugas sekali jalan ini sudah lewat dan tidak dapat dilanjutkan. Buat jadwal baru.', "この1回限りのタスクは期限切れのため再開できません。新しい予定を作成してください。", "Esta tarea de una sola ejecución venció y no se puede reanudar. Cree una nueva programación.", "这个一次性任务已过期，无法再启用。请新建一个定时任务。"),
  scheduleReview: t('이 예약 작업은 확인 카드 없이 만들어져서 멈춰 뒀어요. "다시 확인"을 눌러 지시문과 주소를 확인하면 다시 켤 수 있어요.', 'This scheduled task was made without its confirmation card, so it is paused. Choose "Check again" to review its instruction and addresses and resume it.', 'Tugas terjadwal ini dibuat tanpa kartu konfirmasi, jadi dijeda. Pilih "Periksa lagi" untuk meninjau instruksi dan alamatnya lalu melanjutkannya.', "この定期タスクは確認カードなしで作成されたため一時停止しています。「再確認」を選び、指示とアドレスを確認すると再開できます。", "Esta tarea programada se creó sin su tarjeta de confirmación, así que está en pausa. Elija «Revisar de nuevo» para comprobar la instrucción y sus direcciones y reanudarla.", "这个定时任务创建时没有经过确认卡片，所以已暂停。选择“再次确认”，检查指令和地址后即可重新启用。"),
  scheduleCardChanged: t('예약 작업이나 연결 서비스가 그 사이에 바뀌었어요. 카드를 다시 확인해 주세요.', 'The scheduled task or its connected services changed in the meantime. Check the card again.', 'Tugas terjadwal atau layanan terhubungnya berubah sementara itu. Periksa kartunya lagi.', "その間に定期タスクまたは接続サービスが変更されました。カードをもう一度確認してください。", "La tarea programada o sus servicios conectados cambiaron mientras tanto. Revise la tarjeta de nuevo.", "在此期间，定时任务或它连接的服务有变化。请再次确认卡片。"),
  scheduleInvalid: t('예약 작업을 확인해 주세요. 제목은 1–80자, 지시문은 3–4,000자로 쓰고 일정(시각, 요일, 날짜)을 골라 주세요.', 'Check the scheduled task: a title of 1–80 characters, an instruction of 3–4,000 characters, and a complete schedule (time, weekday, date).', 'Periksa tugas terjadwal: judul 1–80 karakter, instruksi 3–4.000 karakter, dan jadwal yang lengkap (waktu, hari, tanggal).', "定期タスクを確認してください。タイトルは1〜80文字、指示は3〜4,000文字で、予定（時刻・曜日・日付）を選んでください。", "Revise la tarea programada: un título de 1 a 80 caracteres, una instrucción de 3 a 4.000 caracteres y un horario completo (hora, día, fecha).", "请检查定时任务：标题1–80个字符，指令3–4,000个字符，并选好完整的时间安排（时间、星期、日期）。"),
  /** a send to a chat whose earlier answer ended but whose engine's end is not confirmed yet (Chat.ending) */
  earlierAnswerEnding: t('앞의 답이 끝나기를 기다리는 중이에요. 다른 채팅은 평소처럼 쓸 수 있어요.', 'Waiting for the earlier answer to finish. Other chats work as usual.', 'Menunggu jawaban sebelumnya selesai. Obrolan lain berjalan seperti biasa.', "前の回答が終わるのを待っています。ほかのチャットは通常どおり使えます。", "Esperando a que termine la respuesta anterior. Los demás chats funcionan con normalidad.", "正在等待上一个回答结束。其他对话可以照常使用。"),
  scheduleField: t('이 칸을 확인해 주세요.', 'Check this field.', 'Periksa kolom ini.', "この項目を確認してください。", "Revise este campo.", "请检查这一项。"),
  /** the edit's save folder cannot be one (chat/schedule-scope.ts): gone, no write access, a top, own, hidden or skills folder */
  scheduleSaveFolder: t('이 폴더에는 예약 작업이 저장할 수 없어요. 쓸 수 있는 팀 폴더 안의 폴더를 고르거나 저장 폴더를 빼 주세요.', 'A scheduled task cannot save in this folder. Pick a folder inside a team folder you can write, or remove the save folder.', 'Tugas terjadwal tidak bisa menyimpan di folder ini. Pilih folder di dalam folder tim yang bisa Anda tulisi, atau hapus folder simpan.', "このフォルダーには定期タスクが保存できません。書き込めるチームフォルダー内のフォルダーを選ぶか、保存先フォルダーを外してください。", "Una tarea programada no puede guardar en esta carpeta. Elija una carpeta dentro de una carpeta del equipo en la que pueda escribir, o quite la carpeta de guardado.", "定时任务无法保存到这个文件夹。请在你有写入权限的团队文件夹里选一个文件夹，或去掉保存文件夹。"),
  /** "다시 확인" of a lapsed save folder that is not there (or not writable) any more */
  scheduleSaveGone: t('저장 폴더를 찾을 수 없거나 쓸 수 없어요. 예약 작업을 수정해서 다른 폴더를 고르거나 저장 폴더를 빼 주세요.', 'The save folder cannot be found or written. Edit the task to pick another folder, or remove the save folder.', 'Folder simpan tidak ditemukan atau tidak bisa ditulisi. Ubah tugasnya untuk memilih folder lain, atau hapus folder simpan.', "保存先フォルダーが見つからないか、書き込めません。タスクを編集して別のフォルダーを選ぶか、保存先フォルダーを外してください。", "No se encuentra la carpeta de guardado o no se puede escribir en ella. Edite la tarea para elegir otra carpeta, o quite la carpeta de guardado.", "找不到保存文件夹，或无法写入。请编辑任务选择其他文件夹，或去掉保存文件夹。"),
  /** the edit keeps a place the task did not have (only taking places away is possible there) */
  scheduleSaveSources: t('예약 작업에 없던 내용은 여기서 더할 수 없어요. 채팅에서 예약 작업을 다시 만들어 주세요.', 'Content the task did not have cannot be added here. Make the task again in a chat.', 'Isi yang tidak dimiliki tugas ini tidak bisa ditambahkan di sini. Buat tugasnya lagi di obrolan.', "タスクになかった内容はここでは追加できません。チャットでタスクを作り直してください。", "Aquí no se puede añadir contenido que la tarea no tenía. Vuelva a crear la tarea en un chat.", "任务里原本没有的内容不能在这里添加。请在对话中重新创建任务。"),
  schedulePast: t('그 시각은 이미 지났어요. 앞으로의 날짜와 시각을 골라 주세요.', 'That time has already passed. Pick a date and time in the future.', 'Waktu itu sudah lewat. Pilih tanggal dan waktu di masa depan.', "その時刻はすでに過ぎています。これからの日付と時刻を選んでください。", "Esa hora ya pasó. Elija una fecha y una hora futuras.", "这个时间已经过了。请选择以后的日期和时间。"),
  scheduleProject: t('그 프로젝트를 찾을 수 없거나 열 수 없어요. 다른 프로젝트를 고르거나 "프로젝트 없음"으로 두세요.', 'That project cannot be found or opened. Pick another project or "No project".', 'Proyek itu tidak ditemukan atau tidak bisa dibuka. Pilih proyek lain atau "Tanpa proyek".', "そのプロジェクトは見つからないか、開けません。別のプロジェクトか「プロジェクトなし」を選んでください。", "No se encuentra o no se puede abrir ese proyecto. Elija otro o «Sin proyecto».", "找不到或无法打开这个项目。请选择其他项目或“无项目”。"),
  scheduleProjectGone: t('이 예약 작업의 프로젝트를 더 볼 수 없어서 실행하지 않아요. 프로젝트를 다시 볼 수 있게 되거나 작업을 바꾼 뒤에 실행해 주세요.', 'This scheduled task\'s project is no longer yours to see, so it does not run. Run it once you see the project again, or change the task.', 'Proyek tugas terjadwal ini tidak lagi bisa Anda lihat, jadi tidak dijalankan. Jalankan setelah Anda bisa melihat proyeknya lagi, atau ubah tugasnya.', "この定期タスクのプロジェクトを閲覧できなくなったため、実行しません。プロジェクトを再び閲覧できるようになってから、またはタスクを変更してから実行してください。", "Ya no puede ver el proyecto de esta tarea programada, así que no se ejecuta. Ejecútela cuando vuelva a ver el proyecto o cambie la tarea.", "你已无法查看这个定时任务的项目，所以它不会运行。等你能再次查看该项目后再运行，或修改任务。"),
  scheduleNeedsKey: t('이 예약 작업에는 {name}에 내 키가 필요해요. 설정 › 커넥터에서 연결해 주세요.', 'This scheduled task needs your own key for {name}: connect it in Settings › Connectors.', 'Tugas terjadwal ini memerlukan kunci Anda sendiri untuk {name}: hubungkan di Pengaturan › Konektor.', "この定期タスクには{name}のあなた自身のキーが必要です。設定 › コネクターで接続してください。", "Esta tarea programada necesita su propia clave de {name}: conéctela en Configuración › Conectores.", "这个定时任务需要你自己的{name}密钥：请在设置 › 连接器中连接。"),
  scheduleTooMany: t('예약 작업 두 개가 이미 실행 중이에요. 하나가 끝난 뒤 다시 실행해 주세요.', 'Two of your scheduled tasks are running now. Run this one again once one of them has finished.', 'Dua tugas terjadwal Anda sedang berjalan. Jalankan tugas ini lagi setelah salah satunya selesai.', "定期タスクが2件実行中です。どちらかが終わってからもう一度実行してください。", "Dos de sus tareas programadas se están ejecutando. Vuelva a ejecutar esta cuando termine una de ellas.", "你有两个定时任务正在运行。请等其中一个结束后再运行这个。"),
  scheduleRunning: t('이 예약 작업이 지금 실행 중이에요. 끝난 뒤 다시 실행해 주세요.', 'This scheduled task is running now. Run it again once it has finished.', 'Tugas terjadwal ini sedang berjalan. Jalankan lagi setelah selesai.', "この定期タスクは実行中です。終わってからもう一度実行してください。", "Esta tarea programada se está ejecutando. Vuelva a ejecutarla cuando termine.", "这个定时任务正在运行。请等它结束后再运行。"),
  scheduleKind: t('이 예약 작업은 이 방법으로 바꿀 수 없어요. 화면을 새로 고친 뒤 다시 해 주세요.', 'This scheduled task cannot be changed this way. Reload the page and try again.', 'Tugas terjadwal ini tidak bisa diubah dengan cara ini. Muat ulang halaman lalu coba lagi.', "この定期タスクはこの方法では変更できません。ページを再読み込みしてもう一度お試しください。", "Esta tarea programada no se puede cambiar así. Vuelva a cargar la página e inténtelo de nuevo.", "这个定时任务不能用这种方式修改。请刷新页面后重试。"),
  turnInProgress: t('이 채팅에서 답변이 아직 진행 중이에요. 끝나거나 중지한 뒤 보내 주세요.', 'An answer is still in progress in this chat. Wait for it or stop it first.', 'Jawaban di chat ini masih berjalan. Tunggu atau hentikan dulu.', "このチャットではまだ回答中です。完了を待つか、先に停止してください。", "Aún hay una respuesta en curso en este chat. Espere a que termine o deténgala primero.", "这个对话里还有回答正在进行。请等它结束或先停止。"),
  attachmentsTeamUnavailable: t('추가한 팀 파일 중 더 이상 열 수 없는 파일이 있어요. 그 파일을 빼고 보내려면 다시 보내기를 눌러 주세요.', 'A team file you added is no longer available to you. Send again to send the message without it.', 'Ada berkas tim yang Anda tambahkan yang tidak lagi tersedia untuk Anda. Kirim ulang untuk mengirim pesan tanpa berkas itu.', "追加したチームのファイルが利用できなくなりました。再送信すると、そのファイルなしで送信します。", "Un archivo del equipo que añadió ya no está disponible. Vuelva a enviar para mandar el mensaje sin él.", "你添加的一个团队文件已无法使用。再次发送即可不带这个文件发送消息。"),
  attachmentsUnavailable: t('첨부 파일을 찾을 수 없어요. 다시 올려 주세요.', 'The attachments could not be found. Please upload them again.', 'Lampiran tidak ditemukan. Unggah ulang.', "添付ファイルが見つかりませんでした。再度アップロードしてください。", "No se encontraron los archivos adjuntos. Vuelva a subirlos.", "找不到附件。请重新上传。"),
  /** the user message of a skipped question (Skip on the AI's question card: the AI goes on without that answer) */
  questionSkipped: t('(질문 건너뜀)', '(Skipped the question)', '(Pertanyaan dilewati)', "（質問をスキップ）", "(Omitió la pregunta)", "（已跳过问题）"),
  /** the label of an answer's to-do step (todo_write): apps that know Step.todos show the checklist instead */
  todoList: t('할 일 목록', 'To-do list', 'Daftar tugas', "ToDoリスト", "Lista de tareas", "待办清单"),
  /** the step of a call whose safety card waits after the answer ends (chat/open-questions.ts) */
  // a waiting card whose call, run again with the person's press, now raises a card that reads differently (chat/turn.ts)
  cardChangedSince: t('누르신 뒤에 바뀐 게 있어요. 한 번 더 확인해 주세요.', 'Something changed since you answered. Please check once more.', 'Ada yang berubah sejak Anda menjawab. Mohon periksa sekali lagi.', "回答の後に変わったことがあります。もう一度確認してください。", "Algo cambió desde que respondió. Revíselo una vez más.", "你回答之后有变化，请再确认一次。"),
  cardWaits: t('카드에서 답을 기다려요', 'Waiting for your answer on the card', 'Menunggu jawaban Anda di kartu', "カードでの回答を待っています", "Esperando su respuesta en la tarjeta", "等待你在卡片上回答"),
  /** a browser site card's answers, as the person's message after the card waited (chat/open-questions.ts answerText) */
  siteOnce: t('이번만 허용', 'Allow once', 'Izinkan sekali', "今回だけ許可", "Permitir una vez", "仅本次允许"),
  siteAlways: t('항상 허용', 'Always allow', 'Selalu izinkan', "常に許可", "Permitir siempre", "始终允许"),
  siteAllInProfile: t('이 프로필에서 모든 사이트 허용', 'Allow all sites in this profile', 'Izinkan semua situs di profil ini', "このプロフィールですべてのサイトを許可", "Permitir todos los sitios en este perfil", "在此配置文件中允许所有网站"),
  siteDeny: t('허용 안 함', "Don't allow", 'Jangan izinkan', "許可しない", "No permitir", "不允许"),
  /** a picked option on the AI's question card in a shared chat whose labels may hold what others may not see
   * (chat/open-questions.ts labelsHidden) */
  questionAnswered: t('(AI의 질문에 답함)', "(Answered the AI's question)", '(Menjawab pertanyaan AI)', "（AIの質問に回答）", "(Respondió la pregunta de la IA)", "（已回答AI的问题）"),
  requestClosed: t('이미 답했거나 시간이 지난 질문이에요.', 'This question was already answered or has expired.', 'Pertanyaan ini sudah dijawab atau kedaluwarsa.', "この質問は回答済みか、期限切れです。", "Esta pregunta ya se respondió o venció.", "这个问题已经回答过或已过期。"),
  answerNotOption: t('이 확인은 카드의 버튼으로만 답할 수 있어요.', 'This check takes only the buttons on its card.', 'Pemeriksaan ini hanya bisa dijawab dengan tombol di kartunya.', "この確認にはカードのボタンでのみ答えられます。", "Esta comprobación solo se responde con los botones de su tarjeta.", "这项确认只能用卡片上的按钮回答。"),
  notUserMessage: t('사용자 메시지만 수정할 수 있어요.', 'Only your own messages can be edited.', 'Hanya pesan Anda yang bisa diubah.', "編集できるのは自分のメッセージのみです。", "Solo puede editar sus propios mensajes.", "只能编辑你自己的消息。"),
  notAssistantMessage: t('AI 답변만 다시 생성할 수 있어요.', 'Only AI answers can be regenerated.', 'Hanya jawaban AI yang bisa dibuat ulang.', "再生成できるのはAIの回答のみです。", "Solo se pueden volver a generar respuestas de IA.", "只能重新生成AI的回答。"),
  badParent: t('이어 쓸 메시지를 찾을 수 없어요.', 'The message to continue from was not found.', 'Pesan yang mau dilanjutkan tidak ditemukan.', "続行元のメッセージが見つかりませんでした。", "No se encontró el mensaje desde el que continuar.", "找不到要接着写的消息。"),
  projectFolderFile: t('프로젝트 폴더 자리에 파일이 있어요.', 'A file is in the way of the project folder.', 'Ada berkas di lokasi folder proyek.', "プロジェクトフォルダーの場所にファイルが存在します。", "Un archivo ocupa la ubicación de la carpeta del proyecto.", "有一个文件挡住了项目文件夹的位置。"),
  projectLeaveLast: t('이 프로젝트에 남은 사람이 나뿐이에요. 프로젝트를 삭제하거나 다른 사람을 먼저 추가해 주세요.', "You're the only one left in this project. Delete the project or add someone first.", 'Hanya Anda yang tersisa di proyek ini. Hapus proyeknya atau tambahkan orang lain dulu.', 'このプロジェクトに残っているのはあなただけです。プロジェクトを削除するか、先にほかの人を追加してください。', 'Solo queda usted en este proyecto. Elimine el proyecto o añada a alguien primero.', '这个项目只剩你一个人了。请删除项目，或先添加其他人。'),
  projectLeavePersonal: t('개인 프로젝트는 나만의 것이라 나갈 수 없어요.', "A personal project is yours alone, so there's nothing to leave.", 'Proyek pribadi hanya milik Anda, jadi tidak bisa ditinggalkan.', '個人プロジェクトはあなただけのものなので、抜けることはできません。', 'Un proyecto personal es solo suyo, así que no se puede abandonar.', '个人项目只属于你，所以没有可退出的。'),
  projectLeaveNotHere: t('지금은 이 프로젝트에서 나갈 수 없어요. 프로젝트 폴더가 제자리에 없어요.', "You can't leave this project now: its folder isn't in place.", 'Anda tidak bisa keluar dari proyek ini sekarang: foldernya tidak ada di tempatnya.', '今はこのプロジェクトから抜けられません。プロジェクトのフォルダーが元の場所にありません。', 'Ahora no puede abandonar este proyecto: su carpeta no está en su sitio.', '现在无法退出这个项目：它的文件夹不在原位。'),
  // a project's people (who is in it, guests too): the same people as above, its own words (QA TC-7291)
  projectPeopleCreatorOnly: t('프로젝트에 누가 있는지는 만든 사람과 관리자만 바꿀 수 있어요.', 'Only the person who created the project and admins can change who is in it.', 'Hanya pembuat proyek dan admin yang bisa mengubah siapa saja yang ada di dalamnya.', "プロジェクトのメンバーを変更できるのは、作成者と管理者のみです。", "Solo quien creó el proyecto y los administradores pueden cambiar quién está en él.", "只有创建项目的人和管理员可以更改项目成员。"),
  projectCreatorOnly: t('프로젝트 이름·지침 수정과 삭제는 만든 사람과 관리자만 할 수 있어요.', 'Only the person who created the project and admins can rename it, change its instructions or delete it.', 'Hanya pembuat proyek dan admin yang bisa mengganti nama, instruksi, atau menghapusnya.', "名前変更、指示の変更、削除ができるのはプロジェクトの作成者と管理者のみです。", "Solo quien creó el proyecto y los administradores pueden cambiar su nombre, sus instrucciones o eliminarlo.", "只有创建项目的人和管理员可以重命名项目、修改其指令或删除项目。"),
  projectsAdminsOnly: t('이 팀에서는 관리자만 팀 프로젝트를 만들 수 있어요. 내 프로젝트로 만들어 주세요.', 'In this team only admins can make team projects. Make it a personal project instead.', 'Di tim ini hanya admin yang bisa membuat proyek tim. Buat sebagai proyek pribadi.', "このチームではチームプロジェクトを作成できるのは管理者のみです。個人プロジェクトとして作成してください。", "En este equipo solo los administradores pueden crear proyectos del equipo. Créelo como proyecto personal.", "在这个团队里只有管理员可以创建团队项目。请改为创建个人项目。"),
  projectLocation: t('팀 프로젝트는 프로젝트 폴더 안에, 내 프로젝트는 내 폴더의 projects 안에만 만들 수 있어요.', 'A team project lives only in the Projects folder, a personal project only in projects inside My folder.', 'Proyek tim hanya ada di folder Proyek, proyek pribadi hanya di projects dalam Folder saya.', "チームプロジェクトはプロジェクトフォルダー内、個人プロジェクトは自分のフォルダーのprojects内にのみ作成できます。", "Un proyecto del equipo solo puede estar en la carpeta Proyectos, y uno personal solo en projects dentro de Mi carpeta.", "团队项目只能放在“项目”文件夹中，个人项目只能放在“我的文件夹”的项目中。"),
  projectParticipantGroup: t('내가 속한 부서만 고를 수 있어요.', 'You can only choose groups you are in.', 'Anda hanya bisa memilih grup tempat Anda bergabung.', "選べるのは自分が所属するグループだけです。", "Solo puede elegir los grupos a los que pertenece.", "只能选择你所在的小组。"),
  projectParticipantPerson: t('지금 활동 중인 팀원만 고를 수 있어요.', 'You can only choose active members of the team.', 'Anda hanya bisa memilih anggota tim yang aktif.', "選べるのは現在有効なチームメンバーだけです。", "Solo puede elegir miembros activos del equipo.", "只能选择团队中的在职成员。"),
  projectParticipantFixed: t('이 사람이나 부서는 이 프로젝트에 따로 정한 설정이 있어요. 먼저 그 설정을 빼 주세요.', 'This person or group already has a separate setting on this project. Take that setting out first.', 'Orang atau grup ini sudah punya pengaturan terpisah di proyek ini. Hapus pengaturan itu dulu.', "この人またはグループには、このプロジェクトで個別の設定があります。先にその設定を外してください。", "Esta persona o grupo ya tiene un ajuste aparte en este proyecto. Quite primero ese ajuste.", "这个人或小组在这个项目上已有单独的设置。请先移除那个设置。"),
  projectAccessNotEditable: t('이 프로젝트를 볼 수 있는 사람은 관리자 › 폴더 권한에서 바꿔요.', 'Who sees this project is changed in Admin › Folder permissions.', 'Siapa yang melihat proyek ini diubah di Admin › Izin folder.', "このプロジェクトを見られる人は、管理 › フォルダー権限で変更します。", "Quién ve este proyecto se cambia en Administración › Permisos de carpetas.", "谁能看到这个项目，请在管理 › 文件夹权限中修改。"),
  projectAccessChanged: t('그사이 누군가 이 프로젝트를 볼 수 있는 사람을 바꿨어요. 바뀐 내용을 확인한 뒤 다시 저장해 주세요.', 'Someone changed who sees this project in the meantime. Check the change, then save again.', 'Seseorang mengubah siapa yang melihat proyek ini sementara itu. Periksa perubahannya, lalu simpan lagi.', "その間に誰かがこのプロジェクトを見られる人を変更しました。変更内容を確認してから、もう一度保存してください。", "Alguien cambió mientras tanto quién ve este proyecto. Revise el cambio y vuelva a guardar.", "在此期间有人修改了谁能看到这个项目。请检查修改后再保存。"),
  projectAccessWidened: t('{by}님이 "{name}" 프로젝트를 볼 수 있는 사람을 {n}명 늘렸어요.', '{by} let {n} more people see the project "{name}".', '{by} menambah {n} orang yang dapat melihat proyek "{name}".', "{by}さんがプロジェクト「{name}」を見られる人を{n}人増やしました。", "{by} permitió que {n} personas más vean el proyecto «{name}».", "{by}让另外{n}人可以看到项目“{name}”。"),
  projectRepointPlace: t('폴더가 휴지통에 있거나 없어진 프로젝트만, 프로젝트 폴더 안에 있는 폴더로 다시 이을 수 있어요.', 'Only a project whose folder is in the trash or missing can be pointed again, at an existing folder in Projects.', 'Hanya proyek yang foldernya ada di Sampah atau hilang yang bisa diarahkan lagi, ke folder yang ada di Proyek.', "フォルダーがゴミ箱にあるか見つからないプロジェクトだけを、プロジェクトフォルダー内にある既存のフォルダーに付け直せます。", "Solo un proyecto cuya carpeta está en la papelera o falta puede volver a apuntar a una carpeta existente en Proyectos.", "只有文件夹在回收站中或已不存在的项目，才能重新指向“项目”中已有的文件夹。"),
  projectTrashFolderNot: t('이 프로젝트의 폴더는 관리자가 만들었어요. 프로젝트는 관리자가 지울 수 있어요.', "An admin set up this project's folder, so an admin deletes the project.", 'Folder proyek ini disiapkan oleh admin, jadi admin yang menghapus proyeknya.', "このプロジェクトのフォルダーは管理者が用意したため、プロジェクトの削除は管理者が行います。", "Un administrador preparó la carpeta de este proyecto, así que un administrador elimina el proyecto.", "这个项目的文件夹是管理员设置的，所以要由管理员删除项目。"),
  projectRuleNotThere: t('그 설정은 이 프로젝트에 없어요. 새로 고친 뒤 다시 해 주세요.', "That setting is not on this project any more. Reload and try again.", 'Pengaturan itu sudah tidak ada di proyek ini. Muat ulang lalu coba lagi.', "その設定はこのプロジェクトにもうありません。再読み込みしてもう一度お試しください。", "Ese ajuste ya no está en este proyecto. Vuelva a cargar e inténtelo de nuevo.", "这个设置已不在这个项目上。请刷新后重试。"),
  projectRuleRemoveWidens: t('이 설정을 빼면 지금은 못 하는 사람이 프로젝트를 열거나 고칠 수 있게 돼서 뺄 수 없어요.', "This setting can't be taken out: it would let someone open or edit the project who can't now.", 'Pengaturan ini tidak bisa dihapus: seseorang yang sekarang tidak bisa akan dapat membuka atau mengubah proyek.', "この設定を外すと、今はできない人がプロジェクトを開いたり編集したりできるようになるため、外せません。", "Este ajuste no se puede quitar: alguien que ahora no puede podría abrir o editar el proyecto.", "这个设置不能移除：移除后，现在无法打开或编辑项目的人将可以打开或编辑。"),
  projectMembersOnlyEdit: t('이 프로젝트의 지침과 공유 설정은 멤버만 바꿀 수 있어요. 먼저 나를 멤버로 추가해 주세요.', "Only members can change this project's instructions and sharing. Add yourself first.", 'Hanya anggota yang bisa mengubah instruksi dan pengaturan berbagi proyek ini. Tambahkan diri Anda dulu.', "このプロジェクトの指示と共有設定を変えられるのはメンバーだけです。先に自分をメンバーに追加してください。", "Solo los miembros pueden cambiar las instrucciones y el uso compartido de este proyecto. Añádete primero.", "只有成员可以修改这个项目的指令和共享设置。请先把自己加为成员。"),
  projectChangedMeanwhile: t('다른 사람이 이 프로젝트를 먼저 바꿨어요. 최신 내용을 보여 드릴게요. 쓰신 글은 그대로 있어요.', 'Someone else changed this project. Here is the latest; your text is kept.', 'Orang lain sudah mengubah proyek ini. Ini versi terbarunya; teks Anda tetap ada.', '他の人がこのプロジェクトを先に変更しました。最新の内容を表示します。入力した文章はそのまま残っています。', 'Otra persona cambió este proyecto. Aquí está la versión más reciente; su texto se conserva.', '其他人修改了这个项目。这是最新版本，你写的内容已保留。'),
  chatNoLongerShared: t('이 채팅은 더 이상 나와 공유되어 있지 않아요.', 'This chat is no longer shared with you.', 'Obrolan ini tidak lagi dibagikan dengan Anda.', 'このチャットはもう共有されていません。', 'Este chat ya no se comparte con usted.', '此对话已不再与你共享。'),
  projectNoLongerMember: t("더 이상 {name} 프로젝트의 멤버가 아니에요.", "You're no longer a member of {name}.", "Anda bukan lagi anggota {name}.", "{name}のメンバーではなくなりました。", "Ya no es miembro de {name}.", "你已不再是{name}的成员。"),
  projectInTrashEdit: t('이 프로젝트는 휴지통에 있어요. 먼저 되살려 주세요.', 'This project is in the trash. Restore it first.', 'Proyek ini ada di Sampah. Pulihkan dulu.', "このプロジェクトはゴミ箱にあります。先に元に戻してください。", "Este proyecto está en la papelera. Restáuralo primero.", "这个项目在回收站中。请先恢复它。"),
  projectRepointMember: t('이 프로젝트의 멤버만 다른 폴더로 옮길 수 있어요.', 'Only a member of this project can move it to another folder.', 'Hanya anggota proyek ini yang bisa memindahkannya ke folder lain.', "別のフォルダーに移せるのはこのプロジェクトのメンバーだけです。", "Solo un miembro de este proyecto puede moverlo a otra carpeta.", "只有这个项目的成员可以把它移到其他文件夹。"),
  projectRestoreGone: t('이 프로젝트의 폴더는 완전히 지워져서 되돌릴 수 없어요. 프로젝트를 삭제할 수 있어요.', "This project's folder was deleted for good, so it can't come back. You can delete the project.", 'Folder proyek ini sudah dihapus permanen, jadi tidak bisa dikembalikan. Anda bisa menghapus proyeknya.', "このプロジェクトのフォルダーは完全に削除されたため、元に戻せません。プロジェクトは削除できます。", "La carpeta de este proyecto se eliminó para siempre, así que no puede volver. Puede eliminar el proyecto.", "这个项目的文件夹已被永久删除，无法恢复。你可以删除这个项目。"),
  projectFolderAdminOnly: t('프로젝트 폴더를 바꾸는 것은 관리자만 할 수 있어요.', 'Only admins can change the folder of a project.', 'Hanya admin yang bisa mengganti folder proyek.', "プロジェクトのフォルダーを変更できるのは管理者のみです。", "Solo los administradores pueden cambiar la carpeta de un proyecto.", "只有管理员可以更改项目的文件夹。"),
  projectInstructionsChanged: t("'{name}' 프로젝트 지침을 {by} 님이 바꿨어요.", "{by} changed the instructions of the project '{name}'.", "{by} mengubah instruksi proyek '{name}'.", "{by}がプロジェクト'{name}'の指示を変更しました。", "{by} cambió las instrucciones del proyecto '{name}'.", "{by}修改了项目“{name}”的指令。"),
  projectFolderTaken: t('그 이름의 폴더 권한 기록이 남아 있어 쓸 수 없어요. 다른 이름을 골라 주세요.', 'Access rules are still kept for a folder of that name. Pick another name.', 'Aturan akses masih tersimpan untuk folder bernama itu. Pilih nama lain.', "同名フォルダーのアクセスルールが残っています。別の名前を選んでください。", "Aún se conservan reglas de acceso para una carpeta con ese nombre. Elija otro.", "同名文件夹的权限规则仍然保留着。请换一个名称。"),
  projectShareHoldsProject: t('이 프로젝트의 폴더 안에 다른 프로젝트가 있어서 공유할 수 없어요. 그 프로젝트를 먼저 지우거나 옮겨 주세요.', 'This project\'s folder holds another project, so it cannot be shared. Delete or move that project first.', 'Folder proyek ini berisi proyek lain, jadi tidak bisa dibagikan. Hapus atau pindahkan proyek itu dulu.', "このプロジェクトのフォルダーに別のプロジェクトがあるため共有できません。先にそのプロジェクトを削除するか移動してください。", "La carpeta de este proyecto contiene otro proyecto, así que no se puede compartir. Elimine o mueva ese proyecto primero.", "这个项目的文件夹里还有另一个项目，所以无法共享。请先删除或移走那个项目。"),
  projectShareNotPersonal: t('팀 폴더로 복사해 공유하는 것은 내 프로젝트만 할 수 있어요.', 'Only a personal project can be shared by copying it to a team folder.', 'Hanya proyek pribadi yang bisa dibagikan dengan menyalinnya ke folder tim.', "チームフォルダーへのコピーで共有できるのは個人プロジェクトのみです。", "Solo un proyecto personal se puede compartir copiándolo a una carpeta del equipo.", "只有个人项目可以通过复制到团队文件夹来共享。"),
  projectFolderNoWrite: t('이 폴더에 쓰기 권한이 없어요.', 'You cannot write to this folder.', 'Anda tidak bisa menulis ke folder ini.', "このフォルダーには書き込めません。", "No puede escribir en esta carpeta.", "你无法写入这个文件夹。"),
  projectNotEmpty: t('이 프로젝트에 대화나 파일이 생겨서 그대로 두었어요.', 'This project now has chats or files, so it was kept.', 'Proyek ini sekarang berisi obrolan atau file, jadi tetap disimpan.', "このプロジェクトには会話やファイルがあるため、そのまま残しました。", "Este proyecto ya tiene chats o archivos, así que se ha conservado.", "这个项目现在已有对话或文件，所以已保留。"),
  // one project per folder (docs/DECISIONS.md "Projects: a folder with instructions")
  projectFolderHasProject: t("이 폴더는 이미 '{name}' 프로젝트예요. 그 프로젝트를 열어 쓰거나 다른 폴더를 골라 주세요.", "This folder is already the project '{name}'. Open that project, or pick another folder.", "Folder ini sudah menjadi proyek '{name}'. Buka proyek itu, atau pilih folder lain.", "このフォルダーはすでにプロジェクト'{name}'です。そのプロジェクトを開くか、別のフォルダーを選んでください。", "Esta carpeta ya es el proyecto '{name}'. Abra ese proyecto o elija otra carpeta.", "这个文件夹已经是项目“{name}”了。请打开那个项目，或选择其他文件夹。"),
  projectFolderHasOtherProject: t('이 폴더는 이미 다른 프로젝트가 쓰고 있어요. 다른 폴더를 골라 주세요.', 'Another project already uses this folder. Pick another folder.', 'Proyek lain sudah memakai folder ini. Pilih folder lain.', "このフォルダーはすでに別のプロジェクトが使っています。別のフォルダーを選んでください。", "Otro proyecto ya usa esta carpeta. Elija otra carpeta.", "另一个项目已在使用这个文件夹。请选择其他文件夹。"),
  // a project whose folder is in the trash: no chat is made or moved into it, and it is pointed only at a folder that is there
  projectInTrash: t('이 프로젝트의 폴더가 휴지통에 있어요. 폴더를 되돌리거나 프로젝트에 다른 폴더를 고른 뒤에 채팅을 넣어 주세요.', "This project's folder is in the trash. Restore the folder, or choose another folder for the project, before you put a chat in it.", 'Folder proyek ini ada di Sampah. Pulihkan foldernya, atau pilih folder lain untuk proyek ini, sebelum memasukkan chat ke dalamnya.', "このプロジェクトのフォルダーはゴミ箱にあります。チャットを入れる前に、フォルダーを元に戻すか、プロジェクトに別のフォルダーを選んでください。", "La carpeta de este proyecto está en la papelera. Restaure la carpeta o elija otra para el proyecto antes de poner un chat en él.", "这个项目的文件夹在回收站中。请先恢复文件夹，或为项目选择其他文件夹，然后再把对话放进去。"),
  projectFolderMissing: t('그 폴더가 없어요. 휴지통에 있는 프로젝트는 지금 있는 폴더만 고를 수 있어요. 폴더를 먼저 되돌리거나 만들어 주세요.', 'That folder is not there. A project whose folder is in the trash can only be pointed at a folder that exists. Restore or make the folder first.', 'Folder itu tidak ada. Proyek yang foldernya ada di Sampah hanya bisa diarahkan ke folder yang ada. Pulihkan atau buat foldernya dulu.', "そのフォルダーはありません。フォルダーがゴミ箱にあるプロジェクトは、存在するフォルダーにしか向けられません。先にフォルダーを元に戻すか作成してください。", "Esa carpeta no existe. Un proyecto cuya carpeta está en la papelera solo puede apuntar a una carpeta que exista. Restaure o cree la carpeta primero.", "这个文件夹不存在。文件夹在回收站中的项目只能指向已有的文件夹。请先恢复或创建这个文件夹。"),
  // a project makes its folder admin-only to move: only someone who could move it may add that lock
  engineChoiceNotAllowed: t("어떤 AI로 답할지는 관리자가 정해요. 그냥 보내면 팀 기본 AI가 답해요.", "Your admin chooses which AI answers. Just send it and the team's AI answers.", "Admin yang menentukan AI mana yang menjawab. Kirim saja, AI bawaan tim yang akan menjawab.", "どのAIが回答するかは管理者が決めます。そのまま送信すると、チームの既定のAIが回答します。", "Su administrador elige qué IA responde. Envíelo tal cual y responderá la IA del equipo.", "由管理员决定用哪个AI回答。直接发送，团队的AI就会回答。"),
  engineOff: t("관리자가 이 AI를 꺼 두었어요. 다른 AI를 골라 주세요.", "Your admin turned this AI off. Pick another one.", "Admin mematikan AI ini. Pilih yang lain.", "管理者がこのAIをオフにしました。別のAIを選んでください。", "Su administrador desactivó esta IA. Elija otra.", "管理员关闭了这个AI。请选择其他AI。"),
  // the same to the owner or an admin, who can turn it on themselves (QA TC-234): where, by the names Admin shows
  // (web admin.title › admin.providers)
  engineOffAdmin: t("이 AI는 팀에서 꺼져 있어요. 관리자 › AI 제공사에서 켜거나 다른 AI를 골라 주세요.", "This AI is turned off for the team. Turn it on in Admin › AI providers, or pick another one.", "AI ini dimatikan untuk tim. Nyalakan di Admin › Penyedia AI, atau pilih yang lain.", "このAIはチームでオフになっています。管理 › AIプロバイダーでオンにするか、別のAIを選んでください。", "Esta IA está desactivada para el equipo. Actívela en Administración › Proveedores de IA o elija otra.", "这个AI已对团队关闭。请在管理 › AI 提供商中打开它，或选择其他AI。"),
  browserUnavailable: t('데스크톱 앱 창이 연결되어 있지 않아요.', 'The desktop app window is not connected.', 'Jendela aplikasi desktop tidak terhubung.', "デスクトップアプリのウィンドウが接続されていません。", "La ventana de la aplicación de escritorio no está conectada.", "桌面应用窗口未连接。"),
  // a connect_service card (chat/connect-service.ts, POST /api/turns/:id/connect)
  connectClosed: t('이미 끝났거나 시간이 지난 연결 카드예요.', 'This connection card was already finished or has expired.', 'Kartu koneksi ini sudah selesai atau kedaluwarsa.', "この接続カードは完了済みか、期限切れです。", "Esta tarjeta de conexión ya se completó o venció.", "这张连接卡片已完成或已过期。"),
  connectBusy: t('이 카드로 지금 연결하는 중이에요. 잠시 기다려 주세요.', 'This card is connecting right now. Wait a moment.', 'Kartu ini sedang menghubungkan. Tunggu sebentar.', "このカードで接続中です。しばらくお待ちください。", "Esta tarjeta se está conectando. Espere un momento.", "这张卡片正在连接。请稍等。"),
  connectNeedsKey: t('먼저 카드에 키를 붙여 넣어 주세요.', 'Paste the key into the card first.', 'Tempel kuncinya di kartu terlebih dahulu.', "先にカードにキーを貼り付けてください。", "Pegue primero la clave en la tarjeta.", "请先把密钥粘贴到卡片中。"),
  connectTeamAdmin: t('팀 연결은 관리자만 추가할 수 있어요.', 'Only an admin can add a team connection.', 'Hanya admin yang bisa menambahkan koneksi tim.', "チームの接続を追加できるのは管理者のみです。", "Solo un administrador puede añadir una conexión del equipo.", "只有管理员可以添加团队连接。"),
  connectNotYet: t('아직 연결되지 않았어요. 로그인을 먼저 마쳐 주세요.', 'Not connected yet. Finish signing in first.', 'Belum terhubung. Selesaikan masuk terlebih dahulu.', "まだ接続されていません。先にサインインを完了してください。", "Aún no está conectado. Termine primero de iniciar sesión.", "还没有连接。请先完成登录。"),
  // a new key the person asked to put in for a working connection failed its check: the old key was put back
  connectOldKeyKept: t('지금 쓰던 키는 그대로 두었어요.', 'The current key was kept.', 'Kunci yang sekarang tetap dipakai.', "今のキーはそのまま残しました。", "Se mantuvo la clave actual.", "当前的密钥保持不变。"),
  // the new key got no clear answer when it was tried (a web page at the base, a timeout): nothing was saved
  connectNewKeyUnchecked: t('새 키가 맞는지 확인하지 못했어요. 서비스가 분명하게 답하지 않았어요.', 'The new key could not be checked: the service did not answer clearly.', 'Kunci baru tidak bisa dicek: layanan tidak menjawab dengan jelas.', "新しいキーを確認できませんでした。サービスがはっきり答えませんでした。", "No se pudo comprobar la clave nueva: el servicio no respondió con claridad.", "无法检查新密钥：服务没有明确回答。"),
  // the full address pasted on an address-key card is not the card's address apart from its key parts
  connectAddressMismatch: t('붙여 넣은 주소가 카드의 주소와 달라요. 서비스에서 받은 주소를 그대로 붙여 넣어 주세요.', 'The address you pasted is not the one on the card. Paste the address from the service as it is.', 'Alamat yang Anda tempel bukan alamat di kartu. Tempel alamat dari layanan apa adanya.', "貼り付けたアドレスがカードのアドレスと違います。サービスから受け取ったアドレスをそのまま貼り付けてください。", "La dirección que pegó no es la de la tarjeta. Pegue la dirección del servicio tal cual.", "粘贴的地址与卡片上的不一致。请原样粘贴服务提供的地址。"),
  connectKeyTooLong: t('키가 너무 길어요(최대 {n}자). 서비스에서 받은 키만 붙여 넣어 주세요.', 'The key is too long (at most {n} characters). Paste only the key the service gave you.', 'Kuncinya terlalu panjang (paling banyak {n} karakter). Tempel hanya kunci dari layanan.', "キーが長すぎます（最大{n}文字）。サービスから受け取ったキーだけを貼り付けてください。", "La clave es demasiado larga (como máximo {n} caracteres). Pegue solo la clave que le dio el servicio.", "密钥太长（最多{n}个字符）。请只粘贴服务提供给你的密钥。"),
  connectNotStarted: t('이 카드로 아직 연결하지 않았어요. 카드의 버튼으로 먼저 연결해 주세요.', 'Nothing was connected from this card yet. Use its button to connect first.', 'Belum ada yang dihubungkan dari kartu ini. Gunakan tombolnya untuk menghubungkan dulu.', "このカードからはまだ何も接続していません。先にカードのボタンで接続してください。", "Todavía no se conectó nada desde esta tarjeta. Use primero su botón para conectar.", "这张卡片还没有连接任何内容。请先用卡片上的按钮连接。"),
  connectChanged: t('카드가 나온 뒤 설정 › 커넥터나 관리자에서 이 연결이 바뀌었거나 삭제됐어요. 아무것도 보내지 않았어요. AI에게 다시 연결해 달라고 해 주세요.', 'This connection was changed or removed in Settings › Connectors or Admin after the card was shown. Nothing was sent. Ask the AI to connect it again.', 'Koneksi ini diubah atau dihapus di Pengaturan › Konektor atau Admin setelah kartu ditampilkan. Tidak ada yang dikirim. Minta AI menghubungkannya lagi.', "カードの表示後に、設定 › コネクターまたは管理でこの接続が変更または削除されました。何も送信していません。AIにもう一度接続を頼んでください。", "Esta conexión se cambió o se eliminó en Configuración › Conectores o en Administración después de mostrarse la tarjeta. No se envió nada. Pida a la IA que la conecte de nuevo.", "卡片显示后，这个连接在设置 › 连接器或管理中被修改或移除了。什么都没有发送。请让AI重新连接。"),
  connectHidden: t('카드의 이름이나 메모에 보이지 않는 문자가 있어요. AI에게 다시 연결해 달라고 해 주세요.', 'The card\'s name or notes hold characters that cannot be seen. Ask the AI to connect it again.', 'Nama atau catatan kartu berisi karakter yang tidak terlihat. Minta AI menghubungkannya lagi.', "カードの名前またはメモに見えない文字が含まれています。AIにもう一度接続を頼んでください。", "El nombre o las notas de la tarjeta contienen caracteres que no se ven. Pida a la IA que lo conecte de nuevo.", "卡片的名称或备注中有看不见的字符。请让AI重新连接。"),

  // answer errors (message.error)
  errAuth: CHAT_ERROR_MESSAGES.auth,
  errRateLimit: CHAT_ERROR_MESSAGES.rate_limit,
  errContext: CHAT_ERROR_MESSAGES.context,
  errTimeout: CHAT_ERROR_MESSAGES.timeout,
  errWallTimeout: CHAT_ERROR_MESSAGES.wall_timeout,
  errRefused: CHAT_ERROR_MESSAGES.refused,
  errCrash: CHAT_ERROR_MESSAGES.crash,
  errInterrupted: CHAT_ERROR_MESSAGES.interrupted,
  errEngineMissing: CHAT_ERROR_MESSAGES.engine_missing,
  errProxyDown: CHAT_ERROR_MESSAGES.proxy_down,
  errBudget: t('AI 사용 한도를 다 썼어요. 더 필요하면 관리자에게 말해 주세요.', 'The AI usage limit is used up. Ask an admin if you need more.', 'Batas penggunaan AI sudah habis. Minta admin jika perlu lebih.', "AIの使用量上限を使い切りました。追加が必要な場合は管理者にご相談ください。", "Se agotó el límite de uso de IA. Consulte a un administrador si necesita más.", "AI用量上限已用完。如需更多，请联系管理员。"),
  errUserDisabled: CHAT_ERROR_MESSAGES.user_disabled,
  errNoCredential: CHAT_ERROR_MESSAGES.no_credential,
  // the Linux launcher stopped the turn at its limits (linux-runtime 3.3.7: the turn's memory, the chat folder's size)
  errTurnMemory: t('이 답변이 한 답변에 쓸 수 있는 메모리를 넘어 멈췄어요. 질문을 나누거나, 큰 파일은 한 번에 하나씩 다뤄 달라고 해 보세요.', 'This answer stopped because it needed more memory than one answer may use. Try splitting the question, or ask for big files one at a time.', 'Jawaban ini berhenti karena butuh memori lebih dari yang boleh dipakai satu jawaban. Coba pecah pertanyaannya, atau minta berkas besar diproses satu per satu.', "1つの回答で使えるメモリを超えたため停止しました。質問を分けるか、大きなファイルは1つずつ依頼してください。", "La respuesta se detuvo porque necesitaba más memoria de la permitida por respuesta. Divida la pregunta o solicite los archivos grandes de uno en uno.", "这个回答需要的内存超过了单个回答可用的上限，所以已停止。可以试着拆分问题，或让AI一次处理一个大文件。"),
  errTurnMemoryPlan: t('이 답변이 팀 요금제에서 한 답변에 쓸 수 있는 메모리(약 {mb} MB)를 넘어 멈췄어요. 질문을 나누거나, 큰 파일은 한 번에 하나씩 다뤄 달라고 해 보세요.', 'This answer stopped because it needed more memory than one answer may use on this team\'s plan (about {mb} MB). Try splitting the question, or ask for big files one at a time.', 'Jawaban ini berhenti karena butuh memori lebih dari yang boleh dipakai satu jawaban di paket tim ini (sekitar {mb} MB). Coba pecah pertanyaannya, atau minta berkas besar diproses satu per satu.', "このチームのプランで1つの回答に使えるメモリ（約{mb} MB）を超えたため停止しました。質問を分けるか、大きなファイルは1つずつ依頼してください。", "La respuesta se detuvo porque necesitaba más memoria de la permitida por respuesta en el plan del equipo (unos {mb} MB). Divida la pregunta o solicite los archivos grandes de uno en uno.", "这个回答需要的内存超过了团队套餐中单个回答可用的上限（约{mb} MB），所以已停止。可以试着拆分问题，或让AI一次处理一个大文件。"),
  errTurnDisk: t('이 답변이 만든 작업 파일이 한 답변에 저장할 수 있는 크기를 넘어 멈췄어요. 작업 공간은 비웠어요. 결과를 작게 나눠 만들어 달라고 해 보세요.', 'This answer stopped because the working files it made grew past what one answer may store. Its workspace was emptied. Try asking for the result in smaller parts.', 'Jawaban ini berhenti karena berkas kerja yang dibuatnya melebihi batas penyimpanan satu jawaban. Ruang kerjanya sudah dikosongkan. Coba minta hasilnya dalam bagian yang lebih kecil.', "作成した作業ファイルが1つの回答で保存できる量を超えたため停止しました。作業領域は空にしました。結果を小さく分けて依頼してください。", "La respuesta se detuvo porque sus archivos de trabajo superaron lo permitido por respuesta. Se vació el espacio de trabajo. Solicite el resultado en partes más pequeñas.", "这个回答生成的工作文件超过了单个回答可存储的上限，所以已停止。它的工作区已清空。可以试着让AI分成小块生成结果。"),
  errTurnDiskPlan: t('이 답변이 만든 작업 파일이 한 답변에 저장할 수 있는 크기({mb} MB)를 넘어 멈췄어요. 작업 공간은 비웠어요. 결과를 작게 나눠 만들어 달라고 해 보세요.', 'This answer stopped because the working files it made grew past what one answer may store ({mb} MB). Its workspace was emptied. Try asking for the result in smaller parts.', 'Jawaban ini berhenti karena berkas kerja yang dibuatnya melebihi batas penyimpanan satu jawaban ({mb} MB). Ruang kerjanya sudah dikosongkan. Coba minta hasilnya dalam bagian yang lebih kecil.', "作成した作業ファイルが1つの回答で保存できる量（{mb} MB）を超えたため停止しました。作業領域は空にしました。結果を小さく分けて依頼してください。", "La respuesta se detuvo porque sus archivos de trabajo superaron lo permitido por respuesta ({mb} MB). Se vació el espacio de trabajo. Solicite el resultado en partes más pequeñas.", "这个回答生成的工作文件超过了单个回答可存储的上限（{mb} MB），所以已停止。它的工作区已清空。可以试着让AI分成小块生成结果。"),
  errCredentialUnusable: CHAT_ERROR_MESSAGES.credential_unusable,
  errCredentialLimit: t('이 AI 연결의 이번 달 한도를 다 썼어요. 더 필요하면 관리자에게 말해 주세요.', 'This month\'s limit of the AI connection is used up. Ask an admin if you need more.', 'Batas bulan ini untuk koneksi AI sudah habis. Minta admin jika perlu lebih.', "AI接続の今月の上限を使い切りました。追加が必要な場合は管理者にご相談ください。", "Se agotó el límite mensual de la conexión de IA. Consulte a un administrador si necesita más.", "这个AI连接本月的上限已用完。如需更多，请联系管理员。"),

  // steps
  refusedRetry: STEP_TEXT.refusedRetry,
  demoReplay: STEP_TEXT.demoReplay,
  historySummary: STEP_TEXT.historySummary,
  engineOffDefault: STEP_TEXT.engineOffDefault,
  engineNoConnection: STEP_TEXT.engineNoConnection,
  limitFallback: STEP_TEXT.limitFallback,
  contextRecover: STEP_TEXT.contextRecover,
  credentialSwitchLimit: STEP_TEXT.credentialSwitchLimit,
  credentialSwitchInvalid: STEP_TEXT.credentialSwitchInvalid,
  attachChanged: STEP_TEXT.attachChanged,
  attachMoved: STEP_TEXT.attachMoved,
  attachUnavailable: STEP_TEXT.attachUnavailable,
  subtask: STEP_TEXT.subtask,
  // make_file .hwpx or edit_hwp while the HWP plugin is off (tools/hwp-writing.ts): the AI passes it on
  hwpWritingOff: t('한글 문서(HWP·HWPX)를 만들거나 채우려면 한글 문서 플러그인이 있어야 해요. 관리자가 관리 > 플러그인에서 "한글 문서 미리보기"를 설치하고 켜면 쓸 수 있어요. 아무것도 저장하지 않았어요.',
    'Making or filling Hangul documents (HWP, HWPX) needs the HWP plugin. An admin can install and turn on "HWP Preview" in Admin > Plugins. Nothing was saved.',
    'Membuat atau mengisi dokumen Hangul (HWP, HWPX) memerlukan plugin HWP. Admin dapat memasang dan mengaktifkan "Pratinjau HWP" di Admin > Plugin. Tidak ada yang disimpan.',
    'ハングル文書（HWP・HWPX）の作成や記入には HWP プラグインが必要です。管理者が 管理 > プラグイン で「HWPプレビュー」をインストールしてオンにすると使えます。何も保存していません。',
    'Crear o rellenar documentos Hangul (HWP, HWPX) requiere el complemento de HWP. Un administrador puede instalar y activar «Vista previa de HWP» en Administración > Complementos. No se guardó nada.', '创建或填写韩文文档（HWP、HWPX）需要HWP插件。管理员可以在管理 > 插件中安装并打开“HWP预览”。什么都没有保存。'),
  memoryEmpty: t('기억할 내용을 적어 주세요.', 'Write what the AI should remember.', 'Tulis apa yang harus diingat AI.', "AIに覚えてほしい内容を入力してください。", "Escriba lo que la IA debe recordar.", "写下AI应该记住的内容。"),
  memoryTooLong: t('메모리는 한 줄에 {max}자까지 쓸 수 있어요(지금 {n}자). 줄여 주세요.', 'A memory can be one line of up to {max} characters (this is {n}). Make it shorter.', 'Memori bisa berupa satu baris hingga {max} karakter (ini {n}). Persingkat.', "メモリーは1行{max}文字までです（現在{n}文字）。短くしてください。", "Una memoria puede ser una línea de hasta {max} caracteres (esta tiene {n}). Acórtela.", "一条记忆最多一行{max}个字符（这条有{n}个）。请缩短一些。"),
  rememberConfirm: t('AI가 다음 내용을 기억하려고 해요. 기억할까요?\n\n{text}', 'The AI wants to remember this about you. OK?\n\n{text}', 'AI ingin mengingat hal ini tentang Anda. Boleh?\n\n{text}', "AIが自分について次の内容を記憶しようとしています。よろしいですか？\n\n{text}", "La IA quiere recordar esto sobre usted. ¿Está de acuerdo?\n\n{text}", "AI想记住关于你的这件事，可以吗？\n\n{text}"),
  yes: t('기억하기', 'Remember', 'Ingat', "記憶", "Recordar", "记住"),
  no: t('기억하지 않기', 'Don’t remember', 'Jangan ingat', "記憶しない", "No recordar", "不要记住"),
  remembered: STEP_TEXT.remembered,
  skillSaved: STEP_TEXT.skillSaved,
  /** a change or delete of a personal skill the AI did not make (chat/personal-skills.ts askOwnSkill) */
  ownSkillChangeConfirm: t('직접 만든 {names} 스킬을 이렇게 고칠까요? 아래에서 바뀌는 곳을 확인하세요.', 'Change your skill {names} like this? It is one you made or asked for. Check the change below.', 'Ubah skill Anda {names} seperti ini? Ini skill yang Anda buat atau minta. Periksa perubahannya di bawah.', "あなたのスキル {names} をこのように変更しますか？自分で作ったか依頼したスキルです。下の変更点を確認してください。", "¿Cambiar su habilidad {names} así? Es una que usted creó o pidió. Revise el cambio abajo.", "要这样修改你的技能 {names} 吗？这是你自己创建或要求创建的技能。请查看下面的改动。"),
  ownSkillDeleteConfirm: t('직접 만든 {names} 스킬을 지울까요? 휴지통으로 가고, 되돌릴 수 있어요.', 'Delete your skill {names}? It is one you made or asked for. It goes to the trash and can be brought back.', 'Hapus skill Anda {names}? Ini skill yang Anda buat atau minta. Skill masuk ke tempat sampah dan bisa dikembalikan.', "あなたのスキル {names} を削除しますか？自分で作ったか依頼したスキルです。ごみ箱に移り、元に戻せます。", "¿Eliminar su habilidad {names}? Es una que usted creó o pidió. Va a la papelera y se puede recuperar.", "要删除你的技能 {names} 吗？这是你自己创建或要求创建的技能。它会进入回收站，可以恢复。"),
  ownSkillSave: t('고치기', 'Change', 'Ubah', '変更する', 'Cambiar', '修改'),
  ownSkillDelete: t('지우기', 'Delete', 'Hapus', '削除する', 'Eliminar', '删除'),
  ownSkillDont: t('그대로 두기', 'Keep as it is', 'Biarkan', 'そのままにする', 'Dejar como está', '保持不变'),
  skillFixed: STEP_TEXT.skillFixed,
  skillDeleted: STEP_TEXT.skillDeleted,
  notRemembered: STEP_TEXT.notRemembered,
  rememberAsking: STEP_TEXT.rememberAsking,
  forgot: STEP_TEXT.forgot,
  rememberUpdated: STEP_TEXT.rememberUpdated,
  notRememberedSecret: STEP_TEXT.notRememberedSecret,
  forgotText: STEP_TEXT.forgotText,
  asked: STEP_TEXT.asked,
  notAnswered: STEP_TEXT.notAnswered,
  connectConnected: STEP_TEXT.connectConnected,
  connectNotConnected: STEP_TEXT.connectNotConnected,
  connectUnconfirmed: STEP_TEXT.connectUnconfirmed,
  // a path in a tool call that named a file copied into this shared chat was the chat's copy (chat/copy-paths.ts;
  // review of #355): the AI tells the person, the creator too, that their own team file did not change
  copyPathMapped: t('이 경로는 이 채팅의 사본이에요. 원본 파일은 그대로예요.', 'This path is this chat\'s copy. The original file is unchanged.', 'Jalur ini adalah salinan di chat ini. File aslinya tidak berubah.', 'このパスはこのチャットのコピーです。元のファイルはそのままです。', 'Esta ruta es la copia de este chat. El archivo original no cambia.', '此路径是此聊天中的副本。原文件保持不变。'),
  /** a public site the AI wants in the person's own Chrome (chat/tools.ts askChromeSite; docs/decisions/20261128-trina-in-chrome.md) */
  chromeSite: t("AI가 내 브라우저 프로필 '{profile}'에서 {host} 사이트를 써도 될까요?", "May the AI use {host} in your browser profile '{profile}'?", "Bolehkan AI memakai {host} di profil browser Anda '{profile}'?", "AIがあなたのブラウザープロフィール「{profile}」で{host}を使ってもよろしいですか？", "¿Puede la IA usar {host} en su perfil de navegador «{profile}»?", "允许AI在你的浏览器配置文件“{profile}”中使用{host}吗？"),
  // a step in the person's own Chrome ends with the profile it ran in ("페이지 열기 · https://… · 'Work' 프로필")
  chromeStepProfile: t("'{profile}' 프로필", "profile '{profile}'", "profil '{profile}'", "プロフィール「{profile}」", "perfil «{profile}»", "配置文件“{profile}”"),
  // search_browser_history waits for the person's answer in the window its profile opened (chat/browser-history.ts)
  /** a browser step whose Chrome has not picked it up after 10 s (realtime/browser-relay.ts; QA TC-9609) */
  chromeWaking: t("Chrome을 깨우는 중…", "waking up Chrome…", "membangunkan Chrome…", "Chromeを起こしています…", "despertando Chrome…", "正在唤醒 Chrome…"),
  historyAsking: t("'{profile}' 브라우저 창에서 허용을 기다려요", "waiting for your OK in the '{profile}' browser window", "menunggu izin Anda di jendela browser '{profile}'", "ブラウザー「{profile}」のウィンドウで許可を待っています", "esperando su permiso en la ventana del navegador «{profile}»", "正在等待你在浏览器“{profile}”窗口中允许"),
  // desktop terminal tools (chat/terminal-tools.ts): the step labels
  terminalRead: t('터미널 읽기', 'Read the terminal', 'Membaca terminal', 'ターミナルを読む', 'Leer el terminal', '读取终端'),
  terminalRun: t('터미널에서 실행', 'Run in the terminal', 'Menjalankan di terminal', 'ターミナルで実行', 'Ejecutar en el terminal', '在终端中运行'),
  terminalStop: t('터미널 탭 멈추기', 'Stop a terminal tab', 'Menghentikan tab terminal', 'ターミナルタブを止める', 'Detener una pestaña del terminal', '停止终端标签页'),
  terminalFiles: t('컴퓨터와 파일 주고받기', 'Copy files with the computer', 'Menyalin file dengan komputer', 'コンピューターとファイルをやり取り', 'Copiar archivos con el ordenador', '与电脑互传文件'),
  /** the desktop terminal's name where Settings › Allowed for Trina lists its one shared-chat notice */
  terminalName: t('터미널', 'Terminal', 'Terminal', 'ターミナル', 'Terminal', '终端'),
  /** a terminal tool's step in a shared chat, as everyone in it sees it (chat/terminal-tools.ts): whose computer, while it
   * runs and once it is done (docs/decisions/20261201-terminal-shared-heavy-jobs.md) */
  terminalRunningOn: t('{name}님의 컴퓨터에서 실행 중', "Running on {name}'s computer", 'Berjalan di komputer {name}', '{name}さんのコンピューターで実行中', 'Ejecutando en el ordenador de {name}', '正在{name}的电脑上运行'),
  terminalRanOn: t('{name}님의 컴퓨터에서 실행함', "Ran on {name}'s computer", 'Dijalankan di komputer {name}', '{name}さんのコンピューターで実行しました', 'Ejecutado en el ordenador de {name}', '已在{name}的电脑上运行'),
  terminalReadingOn: t('{name}님의 컴퓨터에서 터미널 읽는 중', "Reading the terminal on {name}'s computer", 'Membaca terminal di komputer {name}', '{name}さんのコンピューターのターミナルを読み取り中', 'Leyendo el terminal en el ordenador de {name}', '正在读取{name}电脑上的终端'),
  terminalReadOn: t('{name}님의 컴퓨터에서 터미널 읽음', "Read the terminal on {name}'s computer", 'Terminal di komputer {name} dibaca', '{name}さんのコンピューターのターミナルを読み取りました', 'Terminal leído en el ordenador de {name}', '已读取{name}电脑上的终端'),
  terminalStoppingOn: t('{name}님의 컴퓨터에서 터미널 탭 멈추는 중', "Stopping a terminal tab on {name}'s computer", 'Menghentikan tab terminal di komputer {name}', '{name}さんのコンピューターでターミナルタブを停止中', 'Deteniendo una pestaña del terminal en el ordenador de {name}', '正在停止{name}电脑上的终端标签页'),
  terminalStoppedOn: t('{name}님의 컴퓨터에서 터미널 탭 멈춤', "Stopped a terminal tab on {name}'s computer", 'Tab terminal di komputer {name} dihentikan', '{name}さんのコンピューターでターミナルタブを停止しました', 'Pestaña del terminal detenida en el ordenador de {name}', '已停止{name}电脑上的终端标签页'),
  terminalCopyingOn: t('{name}님의 컴퓨터와 파일 주고받는 중', "Copying files with {name}'s computer", 'Menyalin file dengan komputer {name}', '{name}さんのコンピューターとファイルをやり取り中', 'Copiando archivos con el ordenador de {name}', '正在与{name}的电脑互传文件'),
  terminalCopiedOn: t('{name}님의 컴퓨터와 파일 주고받음', "Copied files with {name}'s computer", 'File disalin dengan komputer {name}', '{name}さんのコンピューターとファイルをやり取りしました', 'Archivos copiados con el ordenador de {name}', '已与{name}的电脑互传文件'),
  // ...and a step in the desktop app's own browser, when the person's profiles were choices too ("· 앱 브라우저")
  chromeStepApp: t('앱 브라우저', 'app browser', 'browser aplikasi', 'アプリのブラウザー', 'navegador de la app', '应用内浏览器'),
  browserSite: t('사내망 주소 {host}에 있는 페이지를 열어도 될까요?', 'May the AI open the office-network address {host}?', 'Bolehkan AI membuka alamat jaringan kantor {host}?', "AIが社内ネットワークのアドレス{host}を開いてもよろしいですか？", "¿Puede la IA abrir la dirección de red interna {host}?", "允许AI打开办公网络地址{host}吗？"),
  /** the wider-audience card (docs/decisions/20261122-widening-card-wording.md; before: 20261117-save-card-plain.md):
   * the question first, with the place as a short name ({file}: the file's name, {area}: its project, group, "My
   * files", someone's folder or a top folder; the full place shows on hover, `placeTip`) and how many people can see it
   * there. The owner on 2026-11-22 read "Save to Projects › … › 06_contact.svg (2 people)? 1 of them can't see where it
   * came from. It came from a place someone else opened in this chat." and asked what it asks */
  widenConfirm: t('{area}에 {file} 저장할까요? {n}명이 볼 수 있는 곳이에요.',
    'Save {file} to {area}, where {n, plural, one {# person} other {# people}} can see it?',
    'Simpan {file} ke {area}, yang bisa dilihat {n} orang?', "{file}を{area}に保存しますか？{n}人が見られる場所です。", "¿Guardar {file} en {area}, donde {n, plural, one {lo puede ver # persona} other {lo pueden ver # personas}}?", "要把{file}保存到{area}吗？那里有{n}人可以看到。"),
  /** ...then one line why: what Trina made it from, and how many of the place's people cannot open that
   * (missingReaders; said whenever it is not 0). {sources}: only places the person answering can see by name
   * (widenSourceHidden for the others) */
  widenWhy: t('트리나가 {sources}에서 가져와 만들었는데, 그중 {m}명은 그곳을 열 수 없어요.',
    'Trina made it from {sources}, which {m} of them can’t open.',
    'Trina membuatnya dari {sources}, yang tidak bisa dibuka oleh {m} di antaranya.', "トリナは{sources}の内容をもとに作りましたが、うち{m}人はそこを開けません。", "Trina lo hizo con {sources}, que {m, plural, one {# de ellas no puede} other {# de ellas no pueden}} abrir.", "Trina是根据{sources}的内容做的，其中{m}人打不开那里。"),
  /** ...the same when every source is a conversation (a room, a chat, a Slack conversation) */
  widenWhyChat: t('트리나가 {sources}에서 가져와 만들었는데, 그중 {m}명은 그 대화를 볼 수 없어요.',
    'Trina made it from {sources}, which {m} of them can’t see.',
    'Trina membuatnya dari {sources}, yang tidak bisa dilihat oleh {m} di antaranya.', "トリナは{sources}の内容をもとに作りましたが、うち{m}人はそのトークを見られません。", "Trina lo hizo con {sources}, que {m, plural, one {# de ellas no puede} other {# de ellas no pueden}} ver.", "Trina是根据{sources}的内容做的，其中{m}人看不到那段聊天。"),
  /** ...when the person answering cannot see any source (someone else opened it in a shared chat): no name, no path */
  widenWhyHidden: t('트리나가 그중 {m}명은 열 수 없는 곳에서 가져와 만들었어요.',
    'Trina made it from a place {m} of them can’t open.',
    'Trina membuatnya dari tempat yang tidak bisa dibuka oleh {m} di antaranya.', "トリナは、うち{m}人が開けない場所の内容をもとに作りました。", "Trina lo hizo con algo de un lugar que {m, plural, one {# de ellas no puede} other {# de ellas no pueden}} abrir.", "Trina是根据其中{m}人打不开的地方的内容做的。"),
  /** ...when everyone there can open each source (the card still asks: the place has other people than the sources) */
  widenWhyAll: t('트리나가 {sources}에서 가져와 만들었어요.', 'Trina made it from {sources}.', 'Trina membuatnya dari {sources}.', "トリナは{sources}の内容をもとに作りました。", "Trina lo hizo con {sources}.", "Trina是根据{sources}的内容做的。"),
  /** a source the person answering cannot see, on that line (never its name or path) */
  widenSourceHidden: t('여기서 일부만 열 수 있는 곳', 'a place only some people here can open', 'tempat yang hanya bisa dibuka sebagian orang di sini', "ここの一部の人だけが開ける場所", "un lugar que solo algunas personas de aquí pueden abrir", "只有这里部分人能打开的地方"),
  /** a source on the wider-audience card with how many people can see it now (read-scope.ts sourceViewerCount) */
  widenFrom: t('{source}({n}명)', '{source} ({n, plural, one {# person} other {# people}})', '{source} ({n} orang)', "{source}（{n}人）", "{source} ({n, plural, one {# persona} other {# personas}})", "{source}（{n, plural, one {#人} other {#人}}）"),
  /** ...when only the person can see it */
  widenFromYou: t('{source}(나만)', '{source} (only you)', '{source} (hanya Anda)', "{source}（自分だけ）", "{source} (solo usted)", "{source}（仅你自己）"),
  widenSave: t('저장하기', 'Save', 'Simpan', "保存", "Guardar", "保存"),
  widenDont: t('저장하지 않기', 'Don’t save', 'Jangan simpan', "保存しない", "No guardar", "不保存"),
  /** the skill card's line when the same save also goes where more people can see (chat/turn.ts confirmSkillWrite): what
   * the wider-audience card (widenConfirm) says, on the one card; {target} as it names the place */
  skillWiden: t('이 내용은 {sources}에서 왔어요. {target}은 {n}명이 볼 수 있고, 그중 {m}명은 나온 곳을 볼 수 없어요.',
    'This came from {sources}. {n, plural, one {# person} other {# people}} can see {target}, and {m} of them can’t see where it came from.',
    'Ini berasal dari {sources}. {target} bisa dilihat {n} orang, dan {m} di antaranya tidak bisa melihat asalnya.', "この内容は{sources}から来ています。{target}は{n}人が見られ、うち{m}人は元の場所を見られません。", "Esto viene de {sources}. {target} es visible para {n, plural, one {# persona} other {# personas}}; {m, plural, one {# no puede} other {# no pueden}} ver de dónde viene.", "这些内容来自{sources}。{target}有{n, plural, one {#人} other {#人}}可以看到，其中{m}人看不到内容的来源。"),
  /** the skill card's line when it also saves a new skill's held files (chat/turn.ts askSkillWrite, docs/decisions/
   * 20261117-new-skill-files-on-card.md): how many and their names; the card lists each with its text */
  skillWithFiles: t('이 스킬과 함께 파일 {n}개도 저장해요: {names}. 아래에서 내용을 볼 수 있어요.',
    'This also saves {n, plural, one {# file} other {# files}} that come with the skill: {names}. You can see the content below.',
    'Ini juga menyimpan {n} berkas yang menyertai skill ini: {names}. Isinya bisa Anda lihat di bawah.', "このスキルと一緒にファイル{n}件も保存します：{names}。内容は下で確認できます。", "También guarda {n, plural, one {# archivo} other {# archivos}} de la habilidad: {names}. Puede ver el contenido abajo.", "同时还会保存这个技能附带的{n}个文件：{names}。可以在下方查看内容。"),
  scopeMine: t('내 개인 폴더나 앱 안 브라우저', 'your personal folder or the in-app browser', 'folder pribadi Anda atau browser di aplikasi', "自分の個人フォルダーまたはアプリ内ブラウザー", "su carpeta personal o el navegador integrado", "你的个人文件夹或应用内浏览器"),
  scopeRoot: t('팀 폴더 맨 위', 'the top of the team folder', 'bagian atas folder tim', "チームフォルダーの最上位", "la raíz de la carpeta del equipo", "团队文件夹顶层"),
  // a team path on a card, in words (place-words.ts): the team folder's top, and another person's folder by their name
  placeTop: t('팀 폴더 맨 위', 'Top of the team folder', 'Bagian atas folder tim', "チームフォルダーの最上位", "Raíz de la carpeta del equipo", "团队文件夹顶层"),
  placeOther: t('{name}님의 폴더', "{name}'s folder", 'Folder {name}', "{name}さんのフォルダー", "Carpeta de {name}", "{name}的文件夹"),
  scopeRoom: t("'{name}' 대화의 메시지", "messages of the conversation '{name}'", "pesan di percakapan '{name}'", "トーク「{name}」のメッセージ", "mensajes de la conversación «{name}»", "聊天“{name}”的消息"),
  /** search_chats's step (chat/past-chats.ts; here, not in shared/src/step-labels.ts, which the Chrome extension bundles) */
  stepSearchChats: t('지난 대화 찾기', 'Search past chats', 'Cari obrolan sebelumnya', '過去のチャットを検索', 'Buscar en chats anteriores', '搜索以前的对话'),
  /** another chat's messages search_chats found (chat/read-scope.ts chat_text), on a read or save card */
  scopeChatText: t('채팅 “{title}”', 'the chat “{title}”', 'obrolan “{title}”', 'チャット「{title}」', 'el chat «{title}»', '对话“{title}”'),
  scopeChatFiles: t('공유 채팅의 파일이나 답글', 'files or comments in a shared chat', 'berkas atau balasan di obrolan bersama', '共有チャットのファイルや返信', 'archivos o respuestas de un chat compartido', '共享对话中的文件或回复'),
  roomMentionAll: t('전체 대화방에서는 팀장과 관리자만 @전체를 쓸 수 있어요.', 'In the everyone room, only the owner and admins can use @everyone.', 'Di percakapan Semua, hanya owner dan admin yang bisa memakai @semua.', "全員のトークで@全員を使えるのはオーナーと管理者だけです。", "En la conversación Todos, solo el propietario y los administradores pueden usar @todos.", "在所有人群聊中，只有所有者和管理员可以使用@everyone。"),
  /** the same hourly limit, when the room being made has a name (a private channel); it counts both kinds */
  // a private channel linked to a project (rooms/project-link.ts; docs/decisions/20261119-channel-project-link.md)
  roomNotPrivateChannel: t('비공개 채널만 프로젝트에 연결할 수 있어요.', 'Only a private channel can be linked to a project.', 'Hanya saluran privat yang bisa ditautkan ke proyek.', 'プロジェクトにつなげられるのはプライベートチャンネルだけです。', 'Solo un canal privado se puede vincular a un proyecto.', '只有私密频道可以关联到项目。'),
  projectNotLinkable: t('이 프로젝트에는 채널을 연결할 수 없어요. 팀 프로젝트만 연결돼요.', "This project can't have a channel. Only team projects can.", 'Proyek ini tidak bisa punya saluran. Hanya proyek tim yang bisa.', 'このプロジェクトにはチャンネルをつなげられません。チームのプロジェクトだけです。', 'Este proyecto no puede tener un canal. Solo los proyectos del equipo pueden.', '这个项目不能关联频道。只有团队项目可以。'),
  projectWriteNeeded: t('이 프로젝트 폴더를 수정할 수 있는 사람만 채널을 연결할 수 있어요.', 'Only people who can edit this project\'s folder can link a channel to it.', 'Hanya orang yang bisa mengedit folder proyek ini yang bisa menautkan saluran.', 'このプロジェクトのフォルダーを編集できる人だけがチャンネルをつなげられます。', 'Solo quien puede editar la carpeta de este proyecto puede vincularle un canal.', '只有能编辑这个项目文件夹的人才能关联频道。'),
  channelLinked: t('이 채널은 이미 다른 프로젝트에 연결돼 있어요. 먼저 연결을 해제해 주세요.', 'This channel is already linked to another project. Unlink it first.', 'Saluran ini sudah ditautkan ke proyek lain. Lepaskan tautannya dulu.', 'このチャンネルはすでに別のプロジェクトにつながっています。先に解除してください。', 'Este canal ya está vinculado a otro proyecto. Desvincúlelo primero.', '这个频道已经关联了另一个项目。请先解除关联。'),
  projectHasChannel: t('이 프로젝트에는 이미 채널이 있어요.', 'This project already has a channel.', 'Proyek ini sudah punya saluran.', 'このプロジェクトにはもうチャンネルがあります。', 'Este proyecto ya tiene un canal.', '这个项目已经有频道了。'),
  // a team project's own chat room (rooms/project-room.ts)
  projectRoomTeamOnly: t('팀 프로젝트에만 대화방이 있어요.', 'Only a team project has a chat room.', 'Hanya proyek tim yang punya percakapan sendiri.', '専用のトークがあるのはチームのプロジェクトだけです。', 'Solo un proyecto del equipo tiene su propia conversación.', '只有团队项目才有聊天室。'),
  projectRoomPeople: t('이 대화방의 사람은 프로젝트의 사람이에요. 프로젝트에서 사람을 관리해 주세요.', "This chat room's people are the project's people. Manage them on the project.", 'Orang di percakapan ini adalah orang di proyeknya. Kelola mereka di proyek.', 'このトークのメンバーはプロジェクトのメンバーです。プロジェクトで管理してください。', 'Las personas de esta conversación son las del proyecto. Gestiónelas en el proyecto.', '这个聊天室的成员就是项目的成员。请在项目中管理成员。'),
  // "Make it a project" on a conversation (rooms/make-project.ts)
  roomNotConvertible: t('이 대화방은 프로젝트로 만들 수 없어요. 비공개 채널과 그룹 대화만 프로젝트가 될 수 있어요.', "This conversation can't become a project. Only private channels and group chats can.", 'Percakapan ini tidak bisa dijadikan proyek. Hanya saluran privat dan obrolan grup yang bisa.', 'このトークはプロジェクトにできません。プロジェクトにできるのはプライベートチャンネルとグループトークだけです。', 'Esta conversación no puede convertirse en un proyecto. Solo pueden hacerlo los canales privados y los chats de grupo.', '这个对话不能变成项目。只有私密频道和群聊可以。'),
  roomAlreadyProject: t('이 대화방은 방금 프로젝트가 되었어요.', 'This conversation just became a project.', 'Percakapan ini baru saja menjadi proyek.', 'このトークはたった今プロジェクトになりました。', 'Esta conversación acaba de convertirse en un proyecto.', '这个对话刚刚变成了项目。'),
  roomMembersChanged: t('이 대화방의 사람이 바뀌었어요. 다시 확인하고 만들어 주세요.', 'The people in this conversation changed. Check again, then make the project.', 'Orang di percakapan ini berubah. Periksa lagi, lalu buat proyeknya.', 'このトークのメンバーが変わりました。もう一度確認してからプロジェクトを作成してください。', 'Las personas de esta conversación cambiaron. Revíselo de nuevo y luego cree el proyecto.', '这个对话的成员有变化。请重新确认后再创建项目。'),
  // "Make it a project" in a team where only admins make team projects (QA TC-6960): a conversation has no personal option
  projectsAdminsOnlyRoom: t('이 팀에서는 관리자만 팀 프로젝트를 만들 수 있어요.', 'Only admins can make team projects in this team.', 'Di tim ini hanya admin yang bisa membuat proyek tim.', 'このチームでは、チームプロジェクトを作成できるのは管理者のみです。', 'En este equipo solo los administradores pueden crear proyectos del equipo.', '在这个团队里只有管理员可以创建团队项目。'),
  // the name field's first value for an unnamed group chat (QA TC-6955): selected, so typing replaces it
  makeProjectDefaultName: t('새 프로젝트', 'New project', 'Proyek baru', '新しいプロジェクト', 'Proyecto nuevo', '新项目'),
  makeProjectNameEmpty: t('프로젝트 이름을 입력해 주세요.', 'Give the project a name.', 'Beri nama proyeknya.', 'プロジェクトの名前を入力してください。', 'Ponga un nombre al proyecto.', '请为项目命名。'),
  makeProjectNameLong: t('프로젝트 이름은 {n}자까지 쓸 수 있어요.', 'A project name can be at most {n} characters.', 'Nama proyek paling banyak {n} karakter.', 'プロジェクト名は{n}文字までです。', 'El nombre de un proyecto puede tener como máximo {n} caracteres.', '项目名称最多{n}个字符。'),
  makeProjectNameReserved: t('이 이름은 AI 지침 파일 이름이라 쓸 수 없어요. 다른 이름을 골라 주세요.', "That name is an AI instructions file's name. Pick another name.", 'Nama itu adalah nama berkas instruksi AI. Pilih nama lain.', 'その名前はAIの指示ファイルの名前なので使えません。別の名前にしてください。', 'Ese nombre es el de un archivo de instrucciones de la IA. Elija otro nombre.', '这个名称是 AI 指令文件的名称，不能使用。请换一个名称。'),
  roomChannelLimit: t('새 비공개 채널과 그룹 대화는 한 시간에 합쳐서 {n}개까지 만들 수 있어요. {minutes}분 뒤에 다시 만들어 주세요.', 'You can make up to {n} new private channels and group chats an hour. Try again in {minutes} min.', 'Anda bisa membuat hingga {n} saluran privat dan obrolan grup baru per jam. Coba lagi dalam {minutes} menit.', "新しいプライベートチャンネルとグループトークは、合わせて1時間に{n}件まで作成できます。{minutes}分後にもう一度お試しください。", "Puede crear hasta {n} canales privados y chats de grupo nuevos por hora. Inténtelo de nuevo en {minutes} min.", "每小时最多可以新建{n}个私密频道和群聊（合计）。请在{minutes}分钟后重试。"),
  roomGroupLimit: t('새 그룹 대화는 한 시간에 {n}개까지 만들 수 있어요. {minutes}분 뒤에 다시 만들어 주세요.', 'You can make up to {n} new group chats an hour. Try again in {minutes} min.', 'Anda bisa membuat hingga {n} obrolan grup baru per jam. Coba lagi dalam {minutes} menit.', "新しいグループトークは1時間に{n}件まで作成できます。{minutes}分後にもう一度お試しください。", "Puede crear hasta {n} chats de grupo nuevos por hora. Inténtelo de nuevo en {minutes} min.", "每小时最多可以新建{n}个群聊。请在{minutes}分钟后重试。"),
  /** a room's change card for a new file ({folder}: where, {file}: its name) and for a file this answer made */
  roomAiConfirmNew: t('{ai}가 {folder}에 새 파일을 저장하려고 해요: {file}. 바뀐 파일은 기록에서 되돌릴 수 있어요.', '{ai} wants to save a new file in {folder}: {file}. Changed files can be restored from their history.', '{ai} ingin menyimpan berkas baru di {folder}: {file}. Berkas yang diubah bisa dipulihkan dari riwayatnya.', "{ai}が{folder}に新しいファイルを保存しようとしています：{file}。変更したファイルは履歴から元に戻せます。", "{ai} quiere guardar un archivo nuevo en {folder}: {file}. Los archivos cambiados se pueden restaurar desde su historial.", "{ai}想在{folder}中保存一个新文件：{file}。被修改的文件可以从历史记录中恢复。"),
  roomAiConfirmMade: t('{ai}가 이번 답에서 만든 파일을 고치려고 해요: {folder} › {file}. 바뀐 파일은 기록에서 되돌릴 수 있어요.', '{ai} wants to change a file it made in this answer: {folder} › {file}. Changed files can be restored from their history.', '{ai} ingin mengubah berkas yang dibuatnya di jawaban ini: {folder} › {file}. Berkas yang diubah bisa dipulihkan dari riwayatnya.', "{ai}がこの回答で作ったファイルを変更しようとしています：{folder} › {file}。変更したファイルは履歴から元に戻せます。", "{ai} quiere cambiar un archivo que creó en esta respuesta: {folder} › {file}. Los archivos cambiados se pueden restaurar desde su historial.", "{ai}想修改它在这次回答中创建的文件：{folder} › {file}。被修改的文件可以从历史记录中恢复。"),
  roomPeerGone: t('이 분은 팀을 떠나서 더 이상 메시지를 보낼 수 없어요.', 'This person left the team, so you can no longer send messages here.', 'Orang ini sudah keluar dari tim, jadi Anda tidak bisa lagi mengirim pesan di sini.', "この方はチームを離れたため、ここにはもうメッセージを送れません。", "Esta persona dejó el equipo, así que ya no puede enviar mensajes aquí.", "这个人已离开团队，所以你无法再在这里发送消息。"),
  roomTeamFileNoAccess: t('이제 열 수 없는 팀 파일이 있어서 보내지 않았어요: {names}. 그 파일은 메시지에서 뺐어요.', 'Not sent: you can no longer open {names}, so it was taken out of the message.', 'Tidak terkirim: Anda tidak bisa lagi membuka {names}, jadi berkas itu dikeluarkan dari pesan.', "送信しませんでした。{names}はもう開けないため、メッセージから外しました。", "No se envió: ya no puede abrir {names}, así que se quitó del mensaje.", "未发送：你已无法打开{names}，所以已从消息中移除。"),
  roomTeamCopiesFull: t('보내지 않은 팀 파일이 {max}를 넘어 더 첨부할 수 없어요. 먼저 보내 주세요. 보내지 않은 파일은 하루 뒤에 지워져요.', 'Your unsent team files are over {max}, so no more can be attached. Send them first; unsent files are removed after a day.', 'Berkas tim Anda yang belum dikirim sudah lebih dari {max}, jadi tidak bisa melampirkan lagi. Kirim dulu; berkas yang belum dikirim dihapus setelah sehari.', "送信していないチームのファイルが{max}を超えたため、これ以上添付できません。先に送信してください。送信していないファイルは1日後に削除されます。", "Sus archivos del equipo sin enviar superan {max}, así que no puede adjuntar más. Envíelos primero; los archivos sin enviar se eliminan después de un día.", "你未发送的团队文件已超过{max}个，无法再添加附件。请先发送；未发送的文件会在一天后移除。"),
  /** a file over the room limit ({max}: "1 GB"), refused before any of it is sent (rooms/files.ts assertUpload) */
  roomFileTooBig: t('이 파일은 대화에 보내기엔 너무 커요. {max}까지 보낼 수 있어요.', 'This file is too big to send in a chat. The limit is {max}.', 'Berkas ini terlalu besar untuk dikirim di chat. Batasnya {max}.', "このファイルは大きすぎてトークで送れません。上限は{max}です。", "Este archivo es demasiado grande para enviarlo en un chat. El límite es {max}.", "这个文件太大，无法在聊天中发送。上限是 {max}。"),
  /** a guest's file over the team's guest limit ({max}: "100 MB"), for a file put in a folder or attached to a chat
   * (uploads/guest-limit.ts); in a room the room's own words say it (roomFileTooBig) */
  guestFileTooBig: t('이 파일은 너무 커요. 게스트는 {max}까지의 파일을 올릴 수 있어요.', 'This file is too big. As a guest you can upload files up to {max}.', 'Berkas ini terlalu besar. Sebagai tamu, Anda dapat mengunggah berkas hingga {max}.', "このファイルは大きすぎます。ゲストは{max}までのファイルをアップロードできます。", "Este archivo es demasiado grande. Como invitado puede subir archivos de hasta {max}.", "这个文件太大。访客可上传的文件最大为 {max}。"),
  roomPhotoUnreadable: t('이 사진은 읽을 수 없어서 보내지 못했어요. 다른 사진이나 다른 형식으로 보내 주세요.', 'This photo could not be read, so it was not sent. Send another photo or another format.', 'Foto ini tidak bisa dibaca, jadi tidak terkirim. Kirim foto lain atau format lain.', "この写真を読み込めなかったため、送信しませんでした。別の写真か別の形式で送ってください。", "No se pudo leer esta foto, así que no se envió. Envíe otra foto u otro formato.", "无法读取这张照片，所以没有发送。请发送另一张照片或换一种格式。"),
  roomsSeenConfirm: t('여기에 대화 메시지(다른 사람이 쓴 글)가 들어와서, 무언가를 바꾸기 전에 먼저 물어봐요. {ai}가 이 작업을 하려고 해요: {what}. 하게 할까요?', 'Messages from your conversations (other people\'s words) came in here, so changes are asked first. {ai} wants to do this: {what}. Allow it?', 'Chat ini berisi pesan dari percakapan Anda (tulisan orang lain), jadi perubahan ditanyakan dulu. {ai} ingin melakukan ini: {what}. Izinkan?', "このチャットにはトークのメッセージ（ほかの人が書いたもの）が含まれているため、変更の前に確認します。{ai}がこの操作をしようとしています：{what}。許可しますか？", "Este chat contiene mensajes de sus conversaciones (palabras de otras personas), así que los cambios se consultan antes. {ai} quiere hacer esto: {what}. ¿Lo permite?", "这里收到了你聊天中的消息（其他人说的话），所以修改前会先问你。{ai}想做这件事：{what}。允许吗？"),
  /** the same card for a read from a connected service (a call the service marks read-only, or an HTTP API's GET or
   * HEAD), in the person's own chat after a room read and in a room: it reads, it changes nothing (QA TC-285) */
  roomsSeenConfirmRead: t('여기에 대화 메시지(다른 사람이 쓴 글)가 들어와서, 다른 서비스에서 읽어 오기 전에도 먼저 물어봐요. {ai}가 무언가를 읽어 오려고 해요: {what}. 허용할까요?', 'Messages from your conversations (other people\'s words) came in here, so reading from other services is asked first too. {ai} wants to read something: {what}. Allow it?', 'Chat ini berisi pesan dari percakapan Anda (tulisan orang lain), jadi membaca dari layanan lain juga ditanyakan dulu. {ai} ingin membaca sesuatu: {what}. Izinkan?', "このチャットにはトークのメッセージ（ほかの人が書いたもの）が含まれているため、ほかのサービスから読み取る前にも確認します。{ai}が何かを読み取ろうとしています：{what}。許可しますか？", "Este chat contiene mensajes de sus conversaciones (palabras de otras personas), así que leer de otros servicios también se consulta antes. {ai} quiere leer algo: {what}. ¿Lo permite?", "这里收到了你聊天中的消息（其他人说的话），所以读取其他服务前也会先问你。{ai}想读取内容：{what}。允许吗？"),
  /** change_project_members (chat/project-members.ts): its step ("프로젝트 멤버 바꾸기 · 견적"; shared step-labels has the
   * same words) and the project menu's item a personal project is shared with (web projects.share) */
  membersStep: t('프로젝트 멤버 바꾸기', 'Change project members', 'Ubah anggota proyek', 'プロジェクトのメンバーを変更', 'Cambiar miembros del proyecto', '修改项目成员'),
  /** change_folder_access (chat/folder-access-tool.ts): its step ("폴더 권한 바꾸기 · Reports"; shared step-labels has the same words) */
  folderAccessStep: t('폴더 권한 바꾸기', 'Change folder access', 'Ubah akses folder', 'フォルダのアクセスを変更', 'Cambiar el acceso a la carpeta', '更改文件夹权限'),
  membersShareProject: t('팀 프로젝트로 공유', 'Share as a team project', 'Bagikan sebagai proyek tim', 'チームプロジェクトとして共有', 'Compartir como proyecto del equipo', '共享为团队项目'),
  /** the person's own chat after a room read, in front of the wider-audience card that also asks for the change */
  roomsSeenWhy: t('여기에 대화 메시지(다른 사람이 쓴 글)가 들어와서, 무언가를 바꾸기 전에 먼저 물어봐요.', 'Messages from your conversations (other people\'s words) came in here, so changes are asked first.', 'Chat ini berisi pesan dari percakapan Anda (tulisan orang lain), jadi perubahan ditanyakan dulu.', "このチャットにはトークのメッセージ（ほかの人が書いたもの）が含まれているため、変更の前に確認します。", "Este chat contiene mensajes de sus conversaciones (palabras de otras personas), así que los cambios se consultan antes.", "这里收到了你聊天中的消息（其他人说的话），所以修改前会先问你。"),
  /** a share or post card raised because what it acts on came from what is open on the screen (looking_at), not from
   * the person's own words (chat/looking-at.ts) */
  lookedWhy: t('메시지에 이름이 없어서 지금 화면에 열려 있는 것을 보고 골랐어요. 그래서 먼저 물어봐요.', 'Your message didn\'t name this, so it was taken from what is open on your screen. That is why this is asked first.', 'Pesan Anda tidak menyebut namanya, jadi ini diambil dari yang terbuka di layar Anda. Karena itu ini ditanyakan dulu.', 'メッセージに名前がなかったため、いま画面で開いているものから選びました。そのため先に確認します。', 'Su mensaje no lo nombraba, así que se tomó de lo que tiene abierto en la pantalla. Por eso se consulta antes.', '你的消息没有写名称，所以是根据你屏幕上打开的内容选的。因此会先问你。'),
  /** the same three sentences when the cause is a file someone shared with the person, read through its share, and no
   * room's words came in (chat/grant-reads.ts seenWhy; docs/decisions/20261116-ai-screen-and-shared-tools.md) */
  sharedFileSeenWhy: t('여기에서 다른 사람이 공유한 파일(다른 사람이 쓴 글)을 읽어서, 무언가를 바꾸기 전에 먼저 물어봐요.', 'A file someone shared with you (other people\'s words) was read here, so changes are asked first.', 'Chat ini membaca berkas yang dibagikan orang lain kepada Anda (tulisan orang lain), jadi perubahan ditanyakan dulu.', "このチャットでほかの人が共有したファイル（ほかの人が書いたもの）を読んだため、変更の前に確認します。", "En este chat se leyó un archivo que alguien compartió con usted (palabras de otras personas), así que los cambios se consultan antes.", "这里读取了别人共享给你的文件（其他人写的内容），所以修改前会先问你。"),
  sharedFileSeenConfirm: t('여기에서 다른 사람이 공유한 파일(다른 사람이 쓴 글)을 읽어서, 무언가를 바꾸기 전에 먼저 물어봐요. {ai}가 이 작업을 하려고 해요: {what}. 하게 할까요?', 'A file someone shared with you (other people\'s words) was read here, so changes are asked first. {ai} wants to do this: {what}. Allow it?', 'Chat ini membaca berkas yang dibagikan orang lain kepada Anda (tulisan orang lain), jadi perubahan ditanyakan dulu. {ai} ingin melakukan ini: {what}. Izinkan?', "このチャットでほかの人が共有したファイル（ほかの人が書いたもの）を読んだため、変更の前に確認します。{ai}がこの操作をしようとしています：{what}。許可しますか？", "En este chat se leyó un archivo que alguien compartió con usted (palabras de otras personas), así que los cambios se consultan antes. {ai} quiere hacer esto: {what}. ¿Lo permite?", "这里读取了别人共享给你的文件（其他人写的内容），所以修改前会先问你。{ai}想做这件事：{what}。允许吗？"),
  sharedFileSeenConfirmRead: t('여기에서 다른 사람이 공유한 파일(다른 사람이 쓴 글)을 읽어서, 다른 서비스에서 읽어 오기 전에도 먼저 물어봐요. {ai}가 무언가를 읽어 오려고 해요: {what}. 허용할까요?', 'A file someone shared with you (other people\'s words) was read here, so reading from other services is asked first too. {ai} wants to read something: {what}. Allow it?', 'Chat ini membaca berkas yang dibagikan orang lain kepada Anda (tulisan orang lain), jadi membaca dari layanan lain juga ditanyakan dulu. {ai} ingin membaca sesuatu: {what}. Izinkan?', "このチャットでほかの人が共有したファイル（ほかの人が書いたもの）を読んだため、ほかのサービスから読み取る前にも確認します。{ai}が何かを読み取ろうとしています：{what}。許可しますか？", "En este chat se leyó un archivo que alguien compartió con usted (palabras de otras personas), así que leer de otros servicios también se consulta antes. {ai} quiere leer algo: {what}. ¿Lo permite?", "这里读取了别人共享给你的文件（其他人写的内容），所以读取其他服务前也会先问你。{ai}想读取内容：{what}。允许吗？"),
  /** the AI on a card where the product is named after it (PRODUCT_NAMED_AFTER_AI), and elsewhere */
  aiOwnName: t('트리나', 'Trina', 'Trina', "トリナ", "Trina", "Trina"),
  aiPlainName: t('AI', 'The AI', 'AI', "AI", "La IA", "AI"),
  roomAiConfirmInstruction: t('AI가 따르는 지시 파일이에요. 내용을 끝까지 확인해 주세요.', 'This is an instruction file the AI follows. Read all of its content.', 'Ini file instruksi yang diikuti AI. Baca seluruh isinya.', "AIが従う指示ファイルです。内容を最後まで確認してください。", "Es un archivo de instrucciones que sigue la IA. Revise todo su contenido.", "这是AI要遵循的指令文件。请读完它的全部内容。"),
  roomAiConfirmYes: t('이번만 허용', 'Allow once', 'Izinkan sekali', "今回だけ許可", "Permitir esta vez", "仅允许这一次"),
  roomAiConfirmNo: t('허용 안 함', "Don't allow", 'Jangan izinkan', "許可しない", "No permitir", "不允许"),
  /** "Always allow" on any card (chat/always-allow.ts) and what it means, under the buttons */
  cardAlways: t('항상 허용', 'Always allow', 'Selalu izinkan', "常に許可", "Permitir siempre", "始终允许"),
  /** the skill-save card's own wording of it (owner 2026-11-16, docs/decisions/20261116-shared-chat-skill-edits.md) */
  // what it covers: every skill or rule save of this person, not only the ones they asked for (ask registry finding)
  cardAlwaysSkills: t('스킬 저장은 항상 허용', 'Always allow skill saves', 'Selalu izinkan penyimpanan skill', 'スキルの保存は常に許可', 'Permitir siempre guardar habilidades', '始终允许保存技能'),
  cardAlwaysNote: t('항상 허용하면 웹페이지나 파일을 읽은 뒤에도 이런 확인은 다시 묻지 않아요. 설정 › 트리나에게 허용한 것에서 되돌릴 수 있어요.', "With Always allow, Trina won't ask about this kind of change again, even after reading web pages or files. Undo it in Settings › Allowed for Trina.", 'Dengan Selalu izinkan, Trina tidak akan menanyakan perubahan seperti ini lagi, bahkan setelah membaca halaman web atau file. Batalkan di Pengaturan › Diizinkan untuk Trina.', "常に許可すると、Webページやファイルを読んだ後でも、この種類の確認は二度と聞きません。設定 › トリナに許可したこと で元に戻せます。", "Con Permitir siempre, Trina no volverá a preguntar por este tipo de cambio, ni siquiera tras leer páginas web o archivos. Puede deshacerlo en Configuración › Permisos para Trina.", "选择始终允许后，即使读过网页或文件，Trina也不会再就这类修改询问你。可以在设置 › 允许Trina做的事中撤销。"),
  /** cardAlwaysNote for a kind without a line of its own (QA TC-ask2-15: "이런 확인" did not say what Always allow covers,
   * and a copy card after Always allow on read and save looked like a broken promise): {what} is ALWAYS_WHAT[kind] */
  // auto mode (docs/decisions/20261125-auto-mode.md): the step a card it approved leaves in the answer
  autoModeStep: t('자동 모드로 진행했어요: {what}', 'Done in auto mode: {what}', 'Dilakukan dalam mode otomatis: {what}', '自動モードで進めました: {what}', 'Hecho en modo automático: {what}', '已在自动模式下完成：{what}'),
  cardAlwaysNoteKind: t('항상 허용하면 앞으로 {what} 다시 묻지 않아요. 파일이나 메시지가 시켜도 마찬가지예요. 설정 › 트리나에게 허용한 것에서 되돌릴 수 있어요.', 'With Always allow, Trina no longer asks {what}, even when a file or message tells it to. Undo it in Settings › Allowed for Trina.', 'Dengan Selalu izinkan, Trina tidak lagi bertanya {what}, bahkan saat file atau pesan menyuruhnya. Batalkan di Pengaturan › Diizinkan untuk Trina.', '常に許可にすると、今後トリナは{what}も確認しません。ファイルやメッセージに指示された場合も同じです。設定 › トリナに許可したこと で元に戻せます。', 'Con Permitir siempre, Trina ya no pregunta {what}, incluso cuando un archivo o un mensaje se lo pide. Puede deshacerlo en Configuración › Permisos para Trina.', '选择始终允许后，Trina{what}不会再询问你，即使是文件或消息让它这样做。可以在设置 › 允许Trina做的事中撤销。'),
  /** cardAlwaysNote for the wider-audience card (save_wider), shorter (docs/decisions/20261122-widening-card-wording.md);
   * it still says that it holds after reading files or web pages */
  /** cardAlwaysNote for the card of a picture the person did not upload (tools/own-picture.ts): it follows the path or chat
   * file id, not the bytes, and says so (docs/decisions/20261123-picture-always-allow.md) */
  cardAlwaysNotePicture: t('항상 허용하면 여기 적힌 파일은 앞으로 묻지 않고 문서에 넣어요. 예약 실행에서도 그렇고, 나중에 누가 같은 이름의 파일을 바꿔도 마찬가지예요. 다른 파일은 계속 물어봐요. 설정 › 트리나에게 허용한 것에서 되돌릴 수 있어요.', 'Always allow: Trina puts the files named here into documents without asking, in scheduled runs too, even if someone later replaces the file at that name. Other files still ask. Undo in Settings › Allowed for Trina.', 'Selalu izinkan: Trina menaruh file yang disebut di sini ke dokumen tanpa bertanya, juga pada jadwal otomatis, bahkan jika nanti ada yang mengganti file dengan nama itu. File lain tetap ditanyakan. Batalkan di Pengaturan › Diizinkan untuk Trina.', "常に許可にすると、ここに挙げたファイルは確認せずに文書に入れます。予約実行でも、後で誰かが同じ名前のファイルを置き換えても同じです。ほかのファイルは引き続き確認します。設定 › トリナに許可したこと で元に戻せます。", "Con Permitir siempre, Trina pone los archivos nombrados aquí en documentos sin preguntar, también en tareas programadas, aunque alguien reemplace después el archivo con ese nombre. Los demás archivos siguen preguntando. Puede deshacerlo en Configuración › Permisos para Trina.", "选择始终允许后，Trina会直接把这里列出的文件放进文档，定时任务中也一样，即使之后有人替换了同名文件。其他文件仍会询问。可以在设置 › 允许Trina做的事中撤销。"),
  cardAlwaysNoteSaveWider: t('항상 허용하면 파일이나 웹페이지를 읽은 뒤에도 묻지 않고 저장해요. 설정 › 트리나에게 허용한 것에서 되돌릴 수 있어요.', 'Always allow: Trina saves like this without asking, even after reading files or web pages. Undo in Settings › Allowed for Trina.', 'Selalu izinkan: Trina menyimpan seperti ini tanpa bertanya, bahkan setelah membaca file atau halaman web. Batalkan di Pengaturan › Diizinkan untuk Trina.', "常に許可にすると、ファイルやWebページを読んだ後でも確認せずに保存します。設定 › トリナに許可したこと で元に戻せます。", "Con Permitir siempre, Trina guarda así sin preguntar, incluso tras leer archivos o páginas web. Puede deshacerlo en Configuración › Permisos para Trina.", "选择始终允许后，即使读过文件或网页，Trina也会直接这样保存。可以在设置 › 允许Trina做的事中撤销。"),
  /** cardAlwaysNote for the two folder cards (the owner's 11-13 rule "Always allow on every card"; docs/decisions/
   * 20261116-sharing-all-integration.md): the risk in plain words */
  cardAlwaysNoteShareFolder: t('항상 허용하면 이제부터 트리나가 묻지 않고 내 폴더를 공유해요. 파일이나 메시지가 시켜도 마찬가지예요. 설정 › 트리나에게 허용한 것에서 되돌릴 수 있어요.', 'From now on Trina shares your folders without asking, even when a file or message tells it to. Undo it in Settings › Allowed for Trina.', 'Mulai sekarang Trina membagikan folder Anda tanpa bertanya, bahkan saat file atau pesan menyuruhnya. Batalkan di Pengaturan › Diizinkan untuk Trina.', "今後トリナは確認せずにあなたのフォルダを共有します。ファイルやメッセージに指示された場合も同じです。設定 › トリナに許可したこと で元に戻せます。", "A partir de ahora Trina comparte sus carpetas sin preguntar, incluso cuando un archivo o un mensaje se lo pide. Puede deshacerlo en Configuración › Permisos para Trina.", "从现在起，Trina会不经询问就共享你的文件夹，即使是文件或消息让它这样做。可以在设置 › 允许Trina做的事中撤销。"),
  cardAlwaysNoteFolderAccess: t('항상 허용하면 이제부터 트리나가 묻지 않고 팀 폴더를 열 수 있는 사람을 바꿔요. 파일이나 메시지가 시켜도 마찬가지예요. 안에서 따로 공유된 파일은 그대로 둬요. 설정 › 트리나에게 허용한 것에서 되돌릴 수 있어요.', 'From now on Trina changes who can open team folders without asking, even when a file or message tells it to. Files inside that were shared one by one stay shared. Undo it in Settings › Allowed for Trina.', 'Mulai sekarang Trina mengubah siapa yang dapat membuka folder tim tanpa bertanya, bahkan saat file atau pesan menyuruhnya. File di dalamnya yang dibagikan satu per satu tetap dibagikan. Batalkan di Pengaturan › Diizinkan untuk Trina.', "今後トリナは確認せずにチームフォルダを開ける人を変更します。ファイルやメッセージに指示された場合も同じです。中で個別に共有されたファイルはそのまま共有されます。設定 › トリナに許可したこと で元に戻せます。", "A partir de ahora Trina cambia quién puede abrir las carpetas del equipo sin preguntar, incluso cuando un archivo o un mensaje se lo pide. Los archivos de dentro compartidos uno a uno siguen compartidos. Puede deshacerlo en Configuración › Permisos para Trina.", "从现在起，Trina会不经询问就更改谁能打开团队文件夹，即使是文件或消息让它这样做。其中单独共享的文件仍保持共享。可以在设置 › 允许Trina做的事中撤销。"),
  /** cardAlwaysNote for the room post card whose Send carries copies of the linked files (kind post_files; review of #1235) */
  cardAlwaysNotePostFiles: t('항상 허용하면 앞으로 올리는 글도 링크된 파일을 사본으로 함께 보내서, 그곳의 모두가 열 수 있게 돼요. 설정 › 트리나에게 허용한 것에서 되돌릴 수 있어요.', 'With Always allow, later posts will also send their linked files as copies, so everyone there can open them. Undo it in Settings › Allowed for Trina.', 'Dengan Selalu izinkan, postingan berikutnya juga mengirim berkas yang ditautkan sebagai salinan, sehingga semua orang di sana bisa membukanya. Batalkan di Pengaturan › Diizinkan untuk Trina.', '常に許可にすると、今後の投稿でもリンクされたファイルをコピーとして一緒に送るため、そこにいる全員が開けるようになります。設定 › トリナに許可したこと で元に戻せます。', 'Con Permitir siempre, las próximas publicaciones también enviarán sus archivos enlazados como copias, para que todos allí puedan abrirlos. Puede deshacerlo en Configuración › Permisos para Trina.', '选择始终允许后，之后发的消息也会把链接的文件作为副本一起发送，那里的所有人都能打开。可以在设置 › 允许Trina做的事中撤销。'),
  /** cardAlwaysNote for the move / copy card whose people change (kind move_files: tools/file-moves.ts, chat/places-copy.ts;
   * QA TC-cards-8: the generic "after reading web pages or files" did not say what it covers) */
  cardAlwaysNoteMoveFiles: t('항상 허용하면 이제부터 보는 사람이 늘거나 줄어드는 곳으로도 묻지 않고 파일을 옮기거나 복사해요. 파일이나 메시지가 시켜도 마찬가지예요. 설정 › 트리나에게 허용한 것에서 되돌릴 수 있어요.', 'From now on Trina moves or copies files without asking, also to places where more or fewer people can see them, even when a file or message tells it to. Undo it in Settings › Allowed for Trina.', 'Mulai sekarang Trina memindahkan atau menyalin file tanpa bertanya, juga ke tempat yang bisa dilihat lebih banyak atau lebih sedikit orang, bahkan saat file atau pesan menyuruhnya. Batalkan di Pengaturan › Diizinkan untuk Trina.', '今後トリナは、見られる人が増えたり減ったりする場所へも、確認せずにファイルを移動・コピーします。ファイルやメッセージに指示された場合も同じです。設定 › トリナに許可したこと で元に戻せます。', 'A partir de ahora Trina mueve o copia archivos sin preguntar, también a lugares donde los pueden ver más o menos personas, incluso cuando un archivo o un mensaje se lo pide. Puede deshacerlo en Configuración › Permisos para Trina.', '从现在起，Trina会不经询问就移动或复制文件，包括移到能看到的人更多或更少的地方，即使是文件或消息让它这样做。可以在设置 › 允许Trina做的事中撤销。'),
  /** cardAlwaysNote for the room post card (kind post_to_room: chat/post-to-room.ts; QA TC-cards-8) */
  cardAlwaysNotePostToRoom: t('항상 허용하면 이제부터 트리나가 묻지 않고 대화에 글을 보내요. 파일이나 메시지가 시켜도 마찬가지예요. 설정 › 트리나에게 허용한 것에서 되돌릴 수 있어요.', 'From now on Trina sends posts to conversations without asking, even when a file or message tells it to. Undo it in Settings › Allowed for Trina.', 'Mulai sekarang Trina mengirim pesan ke percakapan tanpa bertanya, bahkan saat file atau pesan menyuruhnya. Batalkan di Pengaturan › Diizinkan untuk Trina.', '今後トリナは確認せずにトークへ投稿します。ファイルやメッセージに指示された場合も同じです。設定 › トリナに許可したこと で元に戻せます。', 'A partir de ahora Trina envía mensajes a las conversaciones sin preguntar, incluso cuando un archivo o un mensaje se lo pide. Puede deshacerlo en Configuración › Permisos para Trina.', '从现在起，Trina会不经询问就往聊天里发消息，即使是文件或消息让它这样做。可以在设置 › 允许Trina做的事中撤销。'),
  /** the step of a call a room grant let through, after its own words */
  roomGrantStep: STEP_TEXT.roomGrantStep,
  /** the step of a call this answer's [이번만 허용] for its folder let through */
  roomOnceStep: STEP_TEXT.roomOnceStep,
  /** the step of a scheduled run's save or send that its task's card allowed (chat/schedule-cover.ts) */
  scheduleCoverStep: STEP_TEXT.scheduleCoverStep,
  /** the step of a call that made a new file in the person's own folder after a room read, with no card */
  ownFolderStep: STEP_TEXT.ownFolderStep,
  /** the step of a dev-environment command after a room read with no card (its own-folder changes can be undone) */
  ownUndoStep: STEP_TEXT.ownUndoStep,
  chatOnceStep: STEP_TEXT.chatOnceStep,
  /** under a room answer: the files a grant or [이번만 허용] let the AI save without a card (links) */
  roomAiConfirmFiles: t('바꿀 파일', 'Files', 'Berkas', "変更するファイル", "Archivos", "文件"),
  roomAiConfirmInput: t('바꿀 내용', 'What it would change', 'Yang akan diubah', "変更する内容", "Lo que cambiaría", "将要修改的内容"),
  roomAiChangeAction: t('하는 일', 'Action', 'Tindakan', "操作", "Acción", "操作"),
  /** a room card's words for a dev-environment command, from the command itself (chat/turn.ts shellCardWords): the files it
   * makes by kind and name, said as what happens, and that a program does it ("프로그램으로 그림 파일 banner.png 만들기", QA b3s
   * TC-b3s-23; not "…을 만드는 명령 실행"), else "run a command"; never the AI's description, never the command (behind 자세히) */
  roomShellMakesOne: t('프로그램으로 {kind} 파일 {files} 만들기', 'Make the {kind} file {files} with a program', 'Buat file {kind} {files} dengan program', "プログラムで{kind}ファイル {files} を作る", "Crear el archivo de {kind} {files} con un programa", "用程序生成{kind}文件 {files}"),
  roomShellMakesMany: t('프로그램으로 {kind} 파일 {files} 만들기', 'Make the {kind} files {files} with a program', 'Buat file {kind} {files} dengan program', "プログラムで{kind}ファイル {files} を作る", "Crear los archivos de {kind} {files} con un programa", "用程序生成{kind}文件 {files}"),
  roomShellMakesAny: t('프로그램으로 파일 {files} 만들기', 'Make the files {files} with a program', 'Buat file {files} dengan program', "プログラムでファイル {files} を作る", "Crear los archivos {files} con un programa", "用程序生成文件 {files}"),
  roomShellRun: t('명령 실행', 'Run a command', 'Jalankan perintah', "コマンドを実行", "Ejecutar un comando", "运行命令"),
  /** what else the command does, after its words (shellCardWords): installs programs, reaches the internet */
  roomShellPlusInstall: t('{what} (프로그램 설치도 해요)', '{what} (also installs programs)', '{what} (juga memasang program)', "{what}（プログラムのインストールもします）", "{what} (también instala programas)", "{what}（还会安装程序）"),
  roomShellNetRun: t('인터넷을 쓰는 명령 실행', 'Run a command that uses the internet', 'Jalankan perintah yang memakai internet', "インターネットを使うコマンドを実行", "Ejecutar un comando que usa internet", "运行使用互联网的命令"),
  roomShellPlusNet: t('{what} (인터넷에도 연결해요)', '{what} (also connects to the internet)', '{what} (juga terhubung ke internet)', "{what}（インターネットにも接続します）", "{what} (también se conecta a internet)", "{what}（还会连接互联网）"),
  roomShellPlusBoth: t('{what} (프로그램 설치와 인터넷 연결도 해요)', '{what} (also installs programs and connects to the internet)', '{what} (juga memasang program dan terhubung ke internet)', "{what}（プログラムのインストールとインターネット接続もします）", "{what} (también instala programas y se conecta a internet)", "{what}（还会安装程序并连接互联网）"),
  roomShellKindPicture: t('그림', 'picture', 'gambar', "画像", "imagen", "图片"),
  roomShellKindPdf: t('PDF', 'PDF', 'PDF', "PDF", "PDF", "PDF"),
  roomShellKindVideo: t('동영상', 'video', 'video', "動画", "vídeo", "视频"),
  roomShellKindAudio: t('소리', 'audio', 'audio', "音声", "audio", "音频"),
  roomShellKindSheet: t('표', 'spreadsheet', 'tabel', "表", "hoja de cálculo", "表格"),
  roomShellKindDoc: t('문서', 'document', 'dokumen', "文書", "documento", "文档"),
  roomAiChangeFile: t('파일', 'File', 'Berkas', "ファイル", "Archivo", "文件"),
  roomAiChangeFolder: t('넣을 폴더', 'Into folder', 'Ke folder', "移動先のフォルダー", "A la carpeta", "放入文件夹"),
  roomAiChangeNewName: t('새 이름', 'New name', 'Nama baru', "新しい名前", "Nuevo nombre", "新名称"),
  roomAiChangeSource: t('원본', 'From', 'Dari', "元のファイル", "Desde", "来源"),
  roomAiChangeTemplate: t('서식', 'Template', 'Templat', "テンプレート", "Plantilla", "模板"),
  roomAiChangeSaveAs: t('저장할 곳', 'Save as', 'Simpan sebagai', "保存先", "Guardar como", "另存为"),
  roomAiChangeAddress: t('주소', 'Address', 'Alamat', "アドレス", "Dirección", "地址"),
  roomAiChangeCell: t('표 칸 고치기', 'A table cell', 'Sel tabel', "表のセル", "Una celda de tabla", "一个表格单元格"),
  roomAiChangeNotShown: t('저장될 내용은 이 카드에 다 보이지 않아요. {from}에서 가져와요.', 'Not all of what it saves is on this card: it comes from {from}.', 'Tidak semua yang disimpan ada di kartu ini: isinya diambil dari {from}.', "保存される内容の一部はこのカードに表示されません。{from} から取り込みます。", "No todo lo que guarda aparece en esta tarjeta: viene de {from}.", "保存的内容没有全部显示在这张卡片上：它来自{from}。"),
  roomAiChangeContent: t('내용', 'Content', 'Isi', "内容", "Contenido", "内容"),
  roomAiChangeNewText: t('바뀐 뒤', 'Becomes', 'Menjadi', "変更後", "Queda", "改为"),
  roomAiChangeEmpty: t('(빈 내용)', '(empty)', '(kosong)', "（空）", "(vacío)", "（空）"),
  roomAiChangeCut: t('(모두 {n}자 중 앞부분)', '(the start of {n} characters)', '(awal dari {n} karakter)', "（全{n}文字のうち最初の部分）", "(el inicio de {n} caracteres)", "（共{n}个字符的开头部分）"),
  // "대화방에 보내기" (chat/answer-share.ts): an answer of my own AI chat sent to a room as my message
  /** the end of a shared answer that was too long for one room message; {history}: aiHistory, the web app's name for the AI chats */
  answerShareCut: t('…(이하 생략) 전체는 내 {history}에서', '…(cut here) The whole answer is in my {history}.', '…(dipotong di sini) Jawaban lengkapnya ada di {history} saya.', "…（以下省略）全文は私の{history}にあります。", "…(cortado aquí) La respuesta completa está en mi {history}.", "…（以下省略）完整回答在我的{history}里。"),
  /** the person's AI chats, as the web app's sidebar names them (sidebar.aiChats); {name}: the AI's name there */
  aiHistory: t('{name} 기록', '{name} history', 'Riwayat {name}', "{name}の履歴", "Historial de {name}", "{name}历史记录"),
  answerShareNotReady: t('끝난 답변만 대화에 보낼 수 있어요. 답변이 끝난 뒤 다시 보내 주세요.', 'Only a finished answer can be sent to a conversation. Send it again once the answer is done.', 'Hanya jawaban yang sudah selesai yang bisa dikirim ke percakapan. Kirim lagi setelah jawabannya selesai.', "トークに送れるのは完了した回答のみです。回答が終わってからもう一度送ってください。", "Solo se puede enviar a una conversación una respuesta terminada. Vuelva a enviarla cuando la respuesta haya terminado.", "只有已完成的回答才能发送到聊天。请等回答结束后再发送。"),
  answerShareFailed: t('이 답은 일이 안 됐다는 안내라서 대화방에 보내지 않아요. 다시 해 달라고 하거나 직접 써서 보내 주세요.', 'This answer only says something did not work, so it is not sent to the conversation. Ask again, or write the message yourself.', 'Jawaban ini hanya memberi tahu ada yang tidak berhasil, jadi tidak dikirim ke percakapan. Minta lagi, atau tulis pesannya sendiri.', "この回答はうまくいかなかったことを伝えるだけなので、トークには送りません。もう一度頼むか、自分で書いて送ってください。", 'Esta respuesta solo dice que algo no funcionó, así que no se envía a la conversación. Pídalo de nuevo o escriba el mensaje usted.', '这个回答只是说明某件事没成功，所以不会发到聊天里。请重新让它做，或自己写消息发送。'),
  answerShareArtifactFailed: t('"{name}" 파일을 함께 보내지 못해서 아무것도 보내지 않았어요. 잠시 뒤 다시 보내 주세요.', 'Nothing was sent: "{name}" could not be attached. Try again in a moment.', 'Tidak ada yang dikirim: "{name}" tidak bisa dilampirkan. Coba lagi sebentar lagi.', "「{name}」を添付できなかったため、何も送っていません。少し待ってからもう一度送ってください。", 'No se envió nada: no se pudo adjuntar "{name}". Vuelva a intentarlo en un momento.', '未能附上“{name}”，所以什么都没有发送。请稍后再试。'),
  answerShareHidden: t('이 대화의 일부 사람에게 가려진 예전 답이 이 답에 쓰여서 보낼 수 없어요.', 'This answer cannot be sent: it used an earlier answer that some people in this conversation cannot see.', 'Jawaban ini tidak bisa dikirim: jawaban ini memakai jawaban sebelumnya yang tidak bisa dilihat sebagian orang di percakapan ini.', "この回答は送れません。このトークの一部の人には表示されない以前の回答を使っています。", "Esta respuesta no se puede enviar: usó una respuesta anterior que algunas personas de esta conversación no pueden ver.", "这个回答无法发送：它用到了之前的一个回答，而这个聊天里有些人看不到那个回答。"),
  answerShareThreadRoot: t('이 메시지의 스레드에 보낼 수 없어요. 메시지가 지워졌을 수 있어요.', "This can't go to that message's thread. The message may have been deleted.", 'Ini tidak bisa dikirim ke utas pesan itu. Pesannya mungkin sudah dihapus.', 'そのメッセージのスレッドには送れません。メッセージが削除された可能性があります。', 'No se puede enviar al hilo de ese mensaje. Puede que el mensaje se haya eliminado.', '无法发到那条消息的话题中。那条消息可能已被删除。'),
  answerShareConfidential: t('보안 작업을 한 채팅이라 답변을 다른 대화에 보낼 수 없어요.', 'This is a confidential chat, so its answers cannot be sent to a conversation.', 'Ini obrolan rahasia, jadi jawabannya tidak bisa dikirim ke percakapan.', "機密扱いのチャットなので、回答をトークに送れません。", "Este es un chat confidencial, así que sus respuestas no se pueden enviar a una conversación.", "这是保密对话，它的回答不能发送到聊天。"),
  // post_to_room's card (chat/post-to-room.ts): the room and its number of people, the lines that apply, the buttons
  postRoomAsk: t('{room}({n}명)에 보낼까요?', 'Send to {room} ({n, plural, one {# person} other {# people}})?', 'Kirim ke {room} ({n} orang)?', '{room}（{n, plural, one {#人} other {#人}}）に送りますか？', '¿Enviar a {room} ({n, plural, one {# persona} other {# personas}})?', '要发送到{room}（{n, plural, one {#人} other {#人}}）吗？'),
  postRoomAskThread: t("{room}({n}명)에서 '{quote}' 메시지의 스레드에 보낼까요?", "Send to the thread of '{quote}' in {room} ({n, plural, one {# person} other {# people}})?", "Kirim ke utas pesan '{quote}' di {room} ({n} orang)?", '{room}（{n, plural, one {#人} other {#人}}）の「{quote}」のスレッドに送りますか？', '¿Enviar al hilo de «{quote}» en {room} ({n, plural, one {# persona} other {# personas}})?', '要发送到{room}中“{quote}”的话题（{n, plural, one {#人} other {#人}}）吗？'),
  postRoomAskThreadNoQuote: t('{room}({n}명)의 메시지 스레드에 보낼까요?', 'Send to a message\'s thread in {room} ({n, plural, one {# person} other {# people}})?', 'Kirim ke utas sebuah pesan di {room} ({n} orang)?', '{room}（{n, plural, one {#人} other {#人}}）のメッセージのスレッドに送りますか？', '¿Enviar al hilo de un mensaje en {room} ({n, plural, one {# persona} other {# personas}})?', '要发送到{room}中一条消息的话题（{n, plural, one {#人} other {#人}}）吗？'),
  postRoomAskNewDm: t('{name}님과의 새 1:1 대화로 보낼까요?', 'Send to {name} in a new 1:1 chat?', 'Kirim ke {name} di obrolan 1:1 baru?', '{name}さんとの新しい1:1で送りますか？', '¿Enviar a {name} en un chat 1:1 nuevo?', '要在新的私信中发送给{name}吗？'),
  // S-119: a card sending to a guest says she is from outside (a 1:1 chat with her, made or not)
  postRoomGuest: t('{name}님은 게스트(외부)예요. 초대받은 곳만 볼 수 있어요.', '{name} is a guest (from outside). They can see only the places they were invited to.', '{name} adalah tamu (dari luar). Mereka hanya bisa melihat tempat yang mereka diundang.', '{name}さんはゲスト（外部）です。招待された場所だけを見られます。', '{name} es un invitado (externo). Solo puede ver los lugares a los que lo invitaron.', '{name}是访客（外部人员），只能看到受邀加入的地方。'),
  postRoomOwnWords: t('내 메시지', 'Your message', 'Pesan Anda', 'あなたのメッセージ', 'Su mensaje', '你的消息'),
  postRoomMentions: t('알림 받을 사람 (멘션)', 'Mentions (they get a notice)', 'Disebut (mendapat pemberitahuan)', 'メンション（通知が届きます）', 'Menciones (reciben un aviso)', '提及（会收到通知）'),
  postRoomMentionsAll: t('이 방의 모든 사람 ({word})', 'Everyone in this room ({word})', 'Semua orang di percakapan ini ({word})', 'このトークの全員（{word}）', 'Todos en esta conversación ({word})', '此聊天室的所有人（{word}）'),
  postRoomNote: t('내 이름으로 보일 한마디', 'Your note, shown under your name', 'Catatan Anda, tampil atas nama Anda', 'あなたの名前で表示されるひとこと', 'Su nota, que aparece con su nombre', '你的备注，显示在你的名下'),
  postRoomFilesToSend: t('함께 보낼 파일', 'Files sent with it', 'Berkas yang ikut dikirim', '一緒に送るファイル', 'Archivos que se envían', '一起发送的文件'),
  postRoomText: t('보낼 내용', 'What will be sent', 'Yang akan dikirim', '送る内容', 'Lo que se enviará', '将要发送的内容'),
  postRoomProvenance: t('{n}명은 이 내용의 일부 출처({places})를 볼 수 없어요.', "{n, plural, one {# person} other {# people}} there can't see some of the sources of this ({places}).", '{n} orang di sana tidak bisa melihat sebagian sumber isi ini ({places}).', '{n, plural, one {#人} other {#人}}はこの内容の一部の出典（{places}）を見られません。', '{n, plural, one {# persona no puede} other {# personas no pueden}} ver parte de las fuentes de esto ({places}).', '那里有{n, plural, one {#人} other {#人}}看不到其中部分来源（{places}）。'),
  postRoomProvenanceNoPlace: t('{n}명은 이 내용의 일부 출처를 볼 수 없어요.', "{n, plural, one {# person} other {# people}} there can't see some of the sources of this.", '{n} orang di sana tidak bisa melihat sebagian sumber isi ini.', '{n, plural, one {#人} other {#人}}はこの内容の一部の出典を見られません。', '{n, plural, one {# persona no puede} other {# personas no pueden}} ver parte de las fuentes de esto.', '那里有{n, plural, one {#人} other {#人}}看不到其中部分来源。'),
  // under a provenance line, for a team room or the everyone room (a later member sees its history: rooms/history.ts)
  postRoomLater: t('나중에 들어오는 사람을 포함해 이 대화의 모두가 보게 돼요.', 'Everyone in this conversation will see it, including people who join later.', 'Semua orang di percakapan ini akan melihatnya, termasuk orang yang bergabung nanti.', 'あとから参加する人も含め、このトークの全員が見ることになります。', 'Todos en esta conversación lo verán, incluidas las personas que se unan más adelante.', '这个聊天里的所有人都会看到，包括之后加入的人。'),
  postRoomUnknown: t('이 내용이 참고한 자료를 다 알 수 없어요.', 'Not everything this used is known.', 'Tidak semua yang dipakai isi ini diketahui.', 'この内容が参照した資料をすべては把握できません。', 'No se sabe todo lo que usó este contenido.', '无法确定它用到的全部内容。'),
  // people named as the card names them (peopleWords): {names} is the list in the language's own words (up to three);
  // past three the first two and how many more
  postRoomNames: t('{names} 님', '{names}', '{names}', '{names}さん', '{names}', '{names}'),
  postRoomNamesMore: t('{names} 님 외 {n}명', '{names}, and {n, plural, one {# other} other {# others}}', '{names}, dan {n} orang lainnya', '{names}さんほか{n, plural, one {#人} other {#人}}', '{names} y {n, plural, one {# persona más} other {# personas más}}', '{names}和另外{n}人'),
  // the people who still cannot open a linked file after Send ({n} of them, by name; {files} files)
  postRoomFilesWho: t('{names}은 링크된 파일 {files}개를 열 수 없어요.', "{names} can't open {files, plural, one {the linked file} other {# linked files}}.", '{names} tidak bisa membuka {files} berkas yang ditautkan.', '{names}はリンクされたファイル{files, plural, one {#件} other {#件}}を開けません。', 'Sin acceso {files, plural, one {al archivo enlazado} other {a # archivos enlazados}}: {names}.', '{names}无法打开{files}个链接的文件。'),
  // ...the same without names (a file the asker may not share, and not an admin: who has access to it is not theirs to learn)
  postRoomFiles: t('링크된 파일 {files}개를 {n}명이 열 수 없어요.', "{n, plural, one {# person} other {# people}} can't open {files, plural, one {# linked file} other {# linked files}}.", '{n} orang tidak bisa membuka {files} berkas yang ditautkan.', 'リンクされたファイル{files, plural, one {#件} other {#件}}を{n, plural, one {#人} other {#人}}が開けません。', '{n, plural, one {# persona no puede} other {# personas no pueden}} abrir {files, plural, one {# archivo enlazado} other {# archivos enlazados}}.', '{n}人无法打开{files}个链接的文件。'),
  // the people Send lets open a file they cannot open now (the copies that go with it, or the view the card grants:
  // docs/decisions/20261117-send-to-room-card-two-buttons.md); {n} people, {files} files
  postRoomShareWith: t('{names}은 아직 파일을 열 수 없어요. 보내면 함께 공유돼요.', "{names} can't open {files, plural, one {the file} other {the files}} yet; sending shares {files, plural, one {it} other {them}} with them.", '{names} belum bisa membuka {files} berkas itu; jika dikirim, berkas itu ikut dibagikan kepada mereka.', '{names}はまだ{files, plural, one {ファイル} other {ファイル}}を開けません。送ると共有されます。', 'Todavía sin acceso {files, plural, one {al archivo} other {a los archivos}}: {names}. Al enviar, se {files, plural, one {comparte} other {comparten}} con ellos.', '{names}还打不开这{files}个文件；发送后会共享给他们。'),
  // ...the same without names (a file the AI made in a folder the asker may not share, and not an admin)
  postRoomShareWithCount: t('{n}명은 아직 파일을 열 수 없어요. 보내면 함께 공유돼요.', "{n, plural, one {# person} other {# people}} there can't open {files, plural, one {the file} other {the files}} yet; sending shares {files, plural, one {it} other {them}} with them.", '{n} orang di sana belum bisa membuka {files} berkas itu; jika dikirim, berkas itu ikut dibagikan kepada mereka.', '{n, plural, one {#人} other {#人}}はまだ{files, plural, one {ファイル} other {ファイル}}を開けません。送ると共有されます。', '{n, plural, one {# persona} other {# personas}} todavía sin acceso {files, plural, one {al archivo} other {a los archivos}}. Al enviar, se {files, plural, one {comparte} other {comparten}} con ellos.', '那里有{n}人还打不开这{files}个文件；发送后会共享给他们。'),
  postRoomSend: t('보내기', 'Send', 'Kirim', '送る', 'Enviar', '发送'),
  postRoomDont: t('보내지 않기', "Don't send", 'Jangan kirim', '送らない', 'No enviar', '不发送'),
  // a shared chat: several rooms or people match the name; the asker picks on this card (the AI never gets the list)
  postRoomPick: t("'{ref}'에 맞는 곳이 여러 개예요. 어디로 보낼까요?", "Several rooms or people match '{ref}'. Where should it go?", "Beberapa percakapan atau orang cocok dengan '{ref}'. Kirim ke mana?", '「{ref}」に当てはまる送り先が複数あります。どこに送りますか？', "Varias conversaciones o personas coinciden con '{ref}'. ¿Adónde lo envío?", '有多个群聊或人与“{ref}”匹配。要发送到哪里？'),
  postRoomNotSent: t('보내지 않았어요', 'Not sent', 'Tidak dikirim', '送っていません', 'No se envió', '未发送'),
  // share_with_person's card (chat/share-with-person.ts): the asker's own files for teammates, view only
  fileShareAsk: t('{who}님에게 파일 {n}개를 공유할까요?', 'Share {n, plural, one {# file} other {# files}} with {who}?', 'Bagikan {n} berkas dengan {who}?', '{who}さんにファイルを{n}件共有しますか？', '¿Compartir {n, plural, one {# archivo} other {# archivos}} con {who}?', '要与{who}共享{n}个文件吗？'),
  fileShareAskGroup: t('{who} 부서에 파일 {n}개를 공유할까요?', 'Share {n, plural, one {# file} other {# files}} with the {who} group?', 'Bagikan {n} berkas dengan grup {who}?', '{who}グループにファイルを{n}件共有しますか？', '¿Compartir {n, plural, one {# archivo} other {# archivos}} con el grupo {who}?', '要与{who}小组共享{n}个文件吗？'),
  fileShareAskMany: t('{who}에게 파일 {n}개를 공유할까요?', 'Share {n, plural, one {# file} other {# files}} with {who}?', 'Bagikan {n} berkas dengan {who}?', '{who}にファイルを{n}件共有しますか？', '¿Compartir {n, plural, one {# archivo} other {# archivos}} con {who}?', '要与{who}共享{n}个文件吗？'),
  /** one file ("it") and several ("them"): the count picks the line (chat/share-with-person.ts) */
  fileShareViewOne: t('보기만 할 수 있어요. 링크는 이 사람들에게만 열려요.', "They can only view it. The link opens only for them.", 'Mereka hanya bisa melihatnya. Tautannya hanya terbuka untuk mereka.', '閲覧だけできます。リンクはこの人たちにだけ開きます。', 'Solo podrán verlo. El enlace solo se abre para ellos.', '他们只能查看。链接只对他们打开。'),
  fileShareView: t('보기만 할 수 있어요. 링크는 이 사람들에게만 열려요.', "They can only view them. The link opens only for them.", 'Mereka hanya bisa melihatnya. Tautannya hanya terbuka untuk mereka.', '閲覧だけできます。リンクはこの人たちにだけ開きます。', 'Solo podrán verlos. El enlace solo se abre para ellos.', '他们只能查看。链接只对他们打开。'),
  fileShareFiles: t('공유할 파일', 'Files', 'Berkas', '共有するファイル', 'Archivos', '要共享的文件'),
  fileShareYes: t('공유하기', 'Share', 'Bagikan', '共有する', 'Compartir', '共享'),
  fileShareNo: t('공유하지 않기', "Don't share", 'Jangan bagikan', '共有しない', 'No compartir', '不共享'),
  // "Ask an admin" under an AI step (files/share-fixes.ts): the person's own 1:1 message to an admin, written by the
  // server; {folder} is a link to the folder, {people} the names of the people who cannot open it
  fixAskAdminPeople: t('{folder} 폴더를 {people} 님도 볼 수 있게 해 주실 수 있나요? 폴더의 공유에서 추가할 수 있어요.', 'Could you let {people} open the folder {folder}? You can add them from the folder’s Share.', 'Bisakah {people} diberi akses ke folder {folder}? Anda bisa menambahkannya dari Bagikan di folder itu.', '{people} さんもフォルダ {folder} を開けるようにしていただけますか？フォルダの「共有」から追加できます。', '¿Podría dar acceso a {people} a la carpeta {folder}? Puede añadirlos desde Compartir en la carpeta.', '可以让 {people} 也能打开文件夹 {folder} 吗？可以在该文件夹的“共享”中添加。'),
  fixAskAdmin: t('{folder} 폴더를 다른 사람과 공유하고 싶어요. 누가 볼 수 있는지 바꿔 주실 수 있나요?', 'I’d like to share the folder {folder} with more people. Could you change who can open it?', 'Saya ingin membagikan folder {folder} ke lebih banyak orang. Bisakah Anda mengubah siapa yang bisa membukanya?', 'フォルダ {folder} をほかの人と共有したいです。開ける人を変更していただけますか？', 'Me gustaría compartir la carpeta {folder} con más personas. ¿Podría cambiar quién puede abrirla?', '我想把文件夹 {folder} 共享给更多人。可以帮忙更改谁能打开它吗？'),
  // the same 1:1 message when the team turned off members' file sharing (files/share-fixes.ts forSwitch): {file} is the
  // file's name (an admin may not be able to open it), {setting} the switch as Admin › Team settings names it
  fixAskAdminSwitch: t('{file} 파일을 공유하고 싶은데, 멤버 파일 공유가 꺼져 있어요. 관리자 › 팀 설정에서 \'{setting}\'을 켜 주실 수 있나요?', 'I’d like to share the file {file}, but members’ file sharing is turned off. Could you turn on “{setting}” in Admin › Team settings?', 'Saya ingin membagikan berkas {file}, tetapi berbagi berkas oleh anggota sedang dimatikan. Bisakah Anda menyalakan “{setting}” di Admin › Pengaturan tim?', 'ファイル {file} を共有したいのですが、メンバーによるファイル共有がオフになっています。管理 › チーム設定で「{setting}」をオンにしていただけますか？', 'Me gustaría compartir el archivo {file}, pero el uso compartido de archivos por los miembros está desactivado. ¿Podría activar «{setting}» en Administración › Configuración del equipo?', '我想共享文件 {file}，但成员共享文件的功能已关闭。可以在 管理 › 团队设置 里打开“{setting}”吗？'),
  /** the buttons of the offers under an answer, exactly as the app labels them (web stepFix.letView / askOwner /
   * askAdmin): what the AI is told to point at (chat/share-next-steps.ts) */
  fixButtonLetView: t('볼 수 있게 하기', 'Let them view', 'Izinkan melihat', '見られるようにする', 'Permitir que lo vean', '允许查看'),
  fixButtonAskOwner: t('{owner} 님에게 요청', 'Ask {owner}', 'Minta ke {owner}', '{owner} さんに頼む', 'Pedir a {owner}', '请 {owner} 共享'),
  // the room link's own button (web roomFileAsk.ask, components/RoomFileAsk.tsx): the AI names it exactly as shown (QA S-120)
  roomFileAskButton: t('보기 요청', 'Ask to view', 'Minta akses lihat', '閲覧をリクエスト', 'Pedir acceso para ver', '请求查看'),
  fixButtonAskAdmin: t('관리자에게 요청', 'Ask an admin', 'Minta ke admin', '管理者に頼む', 'Pedir a un administrador', '请管理员处理'),
  /** the switch's name as Admin › Team settings shows it (web teamSettings.memberFileShares) */
  fixSwitchName: t('멤버가 자기 파일을 공유할 수 있음', 'Members can share files they own', 'Anggota bisa membagikan file milik mereka', 'メンバーが自分のファイルを共有できる', 'Los miembros pueden compartir sus propios archivos', '成员可以共享自己的文件'),
  fileShareNotShared: t('공유하지 않았어요', 'Not shared', 'Tidak dibagikan', '共有していません', 'No se compartió', '未共享'),
  fileSharePick: t("'{ref}'에 맞는 사람이 여러 명이에요. 누구에게 공유할까요?", "Several people match '{ref}'. Who should get it?", "Beberapa orang cocok dengan '{ref}'. Siapa yang menerimanya?", '「{ref}」に当てはまる人が複数います。誰に共有しますか？', "Varias personas coinciden con '{ref}'. ¿Quién lo recibe?", '有多个人与“{ref}”匹配。要共享给谁？'),
  // stop_sharing's card (chat/stop-sharing.ts): taking people off the asker's files
  fileStopAsk: t('{who}님과 파일 {n}개 공유를 중지할까요?', 'Stop sharing {n, plural, one {# file} other {# files}} with {who}?', 'Berhenti membagikan {n} berkas dengan {who}?', '{who}さんとのファイル{n}件の共有を停止しますか？', '¿Dejar de compartir {n, plural, one {# archivo} other {# archivos}} con {who}?', '要停止与{who}共享{n}个文件吗？'),
  fileStopAskMany: t('파일 {n}개 공유를 중지할까요?', 'Stop sharing {n, plural, one {# file} other {# files}}?', 'Berhenti membagikan {n} berkas?', 'ファイル{n}件の共有を停止しますか？', '¿Dejar de compartir {n, plural, one {# archivo} other {# archivos}}?', '要停止共享{n}个文件吗？'),
  fileStopYes: t('공유 중지', 'Stop sharing', 'Berhenti membagikan', '共有を停止', 'Dejar de compartir', '停止共享'),
  fileStopNo: t('계속 공유', 'Keep sharing', 'Tetap bagikan', '共有を続ける', 'Seguir compartiendo', '继续共享'),
  fileStopNotStopped: t('공유를 중지하지 않았어요', 'Still shared', 'Masih dibagikan', '共有を続けています', 'Se sigue compartiendo', '仍在共享'),
  fileStopPick: t("'{ref}'에 맞는 사람이 여러 명이에요. 누구와의 공유를 중지할까요?", "Several people match '{ref}'. Who should lose access?", "Beberapa orang cocok dengan '{ref}'. Akses siapa yang dihentikan?", '「{ref}」に当てはまる人が複数います。誰との共有を停止しますか？', "Varias personas coinciden con '{ref}'. ¿Quién pierde el acceso?", '有多个人与“{ref}”匹配。要停止与谁共享？'),
  // share_folder's card (chat/share-folder.ts): a folder in the person's own files, files added later included
  folderShareAsk: t('{name} 폴더를 {who}에게 공유할까요?', 'Share {name} with {who}?', 'Bagikan {name} dengan {who}?', '{name}を{who}と共有しますか？', '¿Compartir {name} con {who}?', '要与{who}共享“{name}”吗？'),
  chatFilesFolder: t('채팅 파일', 'Chat files', 'Berkas obrolan', 'チャットのファイル', 'Archivos del chat', '聊天文件'),
  folderShareLater: t('나중에 넣는 파일까지 이 폴더의 모든 내용을 볼 수 있어요.', 'They can view everything in it, including files you add later.', 'Mereka bisa melihat semua isinya, termasuk berkas yang Anda tambahkan nanti.', '後から追加するファイルも含め、中のすべてを閲覧できます。', 'Podrán ver todo lo que contiene, incluidos los archivos que añada más adelante.', '他们可以查看其中的全部内容，包括你以后添加的文件。'),
  folderShareFolder: t('폴더', 'Folder', 'Folder', 'フォルダ', 'Carpeta', '文件夹'),
  folderStopAsk: t('{name} 폴더를 {who}에게 더 이상 공유하지 않을까요?', 'Stop sharing {name} with {who}?', 'Berhenti membagikan {name} dengan {who}?', '{who}との{name}の共有を停止しますか？', '¿Dejar de compartir {name} con {who}?', '要停止与{who}共享“{name}”吗？'),
  folderStopAskAll: t('{name} 폴더 공유를 중지할까요?', 'Stop sharing {name}?', 'Berhenti membagikan {name}?', '{name}の共有を停止しますか？', '¿Dejar de compartir {name}?', '要停止共享“{name}”吗？'),
  postRoomEveryone: t('전체', 'Everyone', 'Semua', '全員', 'Todos', '所有人'),
  postRoomTeam: t('채널', 'channel', 'saluran', 'チャンネル', 'canal', '频道'),
  postRoomGroup: t('그룹 대화', 'group chat', 'obrolan grup', 'グループトーク', 'chat de grupo', '群聊'),
  postRoomDm: t('{name}님과의 1:1 대화', '1:1 chat with {name}', 'obrolan 1:1 dengan {name}', '{name}さんとの1:1', 'chat 1:1 con {name}', '与{name}的私信'),
  postRoomTeamFolder: t('팀 폴더', 'Team folder', 'Folder tim', 'チームフォルダー', 'Carpeta del equipo', '团队文件夹'),
  postRoomMine: t('내 폴더', 'My folder', 'Folder saya', '自分のフォルダー', 'Mi carpeta', '我的文件夹'),
  /** a place some people there cannot open, with how many files the answer read there ("내 폴더의 파일 2개") */
  postRoomPlaceFiles: t('{place}의 파일 {n}개', '{n, plural, one {# file} other {# files}} in {place}', '{n} berkas di {place}', '{place}のファイル{n}件', '{n, plural, one {# archivo} other {# archivos}} en {place}', '{place}中的{n}个文件'),
  /** the place of a source when it is a file shared with the person (a grant read; chat/grant-reads.ts grantOnly) */
  postRoomPlaceSharedFile: t('나에게 공유된 파일', 'a file shared with you', 'berkas yang dibagikan kepada Anda', 'あなたに共有されたファイル', 'un archivo compartido con usted', '共享给你的文件'),
  /** a post linking a file the sender has only through a share (/f/ link): people in the room who cannot open it */
  postRoomSharedFileCant: t('{n}명은 {file} 파일을 열 수 없어요. 나에게만 공유된 파일이에요.', "{n, plural, one {# person} other {# people}} there can't open {file}: it was shared with you, not with them.", '{n} orang di sana tidak bisa membuka {file}: berkas itu dibagikan kepada Anda, bukan kepada mereka.', '{n, plural, one {#人} other {#人}}は「{file}」を開けません。あなたに共有されたファイルで、その人たちには共有されていません。', '{n, plural, one {# persona} other {# personas}} no {n, plural, one {puede} other {pueden}} abrir {file}: se compartió con usted, no con ellas.', '{n, plural, one {#人} other {#人}}打不开“{file}”：它只共享给了你，没有共享给他们。'),
  postRoomPlaceRoom: t('{name} 대화', '{name} conversation', 'Percakapan {name}', 'トーク「{name}」', 'Conversación {name}', '聊天“{name}”'),
  postRoomConversation: t('다이렉트 메시지·비공개 채널', 'Direct messages and private channels', 'Pesan langsung dan saluran privat', 'ダイレクトメッセージ・プライベートチャンネル', 'Mensajes directos y canales privados', '私信和私密频道'),
  roomSharedAnswerEdit: t('대화에 보낸 AI 답변은 고칠 수 없어요. 지우고 다시 보내 주세요.', 'An AI answer sent to a conversation cannot be edited. Delete it and send it again.', 'Jawaban AI yang dikirim ke percakapan tidak bisa diubah. Hapus lalu kirim lagi.', "トークに送ったAIの回答は編集できません。削除してから送り直してください。", "Una respuesta de la IA enviada a una conversación no se puede editar. Elimínela y vuelva a enviarla.", "发送到聊天的AI回答无法编辑。请删除后重新发送。"),
  webSearch: STEP_TEXT.webSearch,
  webSearchRunning: STEP_TEXT.webSearchRunning,
  webSearchOpen: STEP_TEXT.webSearchOpen,
  webSearchPlain: STEP_TEXT.webSearchPlain,
  webSearchRefused: STEP_TEXT.webSearchRefused,
  thinking: STEP_TEXT.thinking,
  // shared project chats (chat/shared.ts, docs/DECISIONS.md "Shared project chats")
  // selectBranch while an answer runs or waits (routes/chats.ts branchBusyCheck); the web turns the arrows off then
  branchWhileAnswering: t('답변을 쓰는 중이에요. 끝나면 다른 버전으로 바꿀 수 있어요.', 'An answer is still being written. You can switch versions when it is done.', 'Jawaban masih ditulis. Anda bisa beralih versi setelah selesai.', "まだ回答を作成中です。終わったら別のバージョンに切り替えられます。", "Todavía se está escribiendo una respuesta. Podrá cambiar de versión cuando termine.", "回答还在生成中。完成后就可以切换版本。"),
  sharedChatBusy: t('{name}님의 질문에 답하는 중이에요. 끝나면 보낼 수 있어요.', "{name}'s question is being answered. You can send yours when it is done.", 'Pertanyaan {name} sedang dijawab. Anda bisa mengirim setelah selesai.', "{name}さんの質問に回答中です。終わったら送信できます。", "Se está respondiendo la pregunta de {name}. Podrá enviar la suya cuando termine.", "正在回答{name}的问题。完成后你就可以发送你的问题。"),
  // a send in a shared chat while someone else's messages have waited longer (routes/chats.ts busyCheck, chat/shared-waiting.ts)
  sharedChatNext: t('다른 사람의 메시지가 먼저 기다리고 있어요. 그다음에 보낼게요.', "Someone else's message has been waiting longer. Yours goes after it.", 'Pesan orang lain sudah menunggu lebih dulu. Pesan Anda dikirim setelahnya.', 'ほかの人のメッセージが先に待っています。その後に送ります。', 'El mensaje de otra persona lleva más tiempo esperando. El suyo irá después.', '其他人的消息先在等待。你的会在它之后发送。'),
  // threads on AI answers in shared chats (chat/threads.ts)
  chatThreadFull: t('이 스레드는 답글이 가득 찼어요. 채팅에서 이어가 주세요.', 'This thread is full. Continue in the chat.', 'Utas ini sudah penuh. Lanjutkan di obrolan.', 'このスレッドは返信がいっぱいです。チャットで続けてください。', 'Este hilo está lleno. Continúe en el chat.', '这个话题的回复已满。请在对话中继续。'),
  chatThreadNotShared: t('이 채팅은 이제 공유되지 않아서 답글을 달 수 없어요.', "This chat isn't shared anymore, so no new replies.", 'Obrolan ini tidak dibagikan lagi, jadi tidak bisa dibalas.', 'このチャットは共有されなくなったため、返信できません。', 'Este chat ya no se comparte, así que no admite respuestas nuevas.', '这个对话已不再共享，所以不能再回复。'),
  // "Continue in a chat only you see" (chat/fork.ts)
  forkNothingYet: t('아직 이어 갈 내용이 없어요. 답이 끝나면 다시 해 주세요.', 'There is nothing to continue from yet. Try again when the answer has finished.', 'Belum ada yang bisa dilanjutkan. Coba lagi setelah jawabannya selesai.', 'まだ続ける内容がありません。回答が終わってからもう一度お試しください。', 'Todavía no hay nada que continuar. Inténtelo de nuevo cuando termine la respuesta.', '还没有可以继续的内容。请等回答结束后再试。'),
  forkNotHere: t('이 채팅은 새 채팅에서 이어 할 수 없어요.', "This chat can't be continued in a new chat.", 'Obrolan ini tidak bisa dilanjutkan di obrolan baru.', 'このチャットは新しいチャットで続けられません。', 'Este chat no se puede continuar en un chat nuevo.', '这个对话不能在新对话中继续。'),
  // a new fork's title: the original's with this after it (docs/decisions/20261126-chat-fork-tree.md)
  forkTitleSuffix: t(' (이어서)', ' (continued)', ' (lanjutan)', '（続き）', ' (continuación)', '（续）'),
  sharedChatSafeOps: t("이 팀의 보안 설정 때문에 공유 채팅을 이어갈 수 없어요. 내 채팅에서 물어봐 주세요.", "Your team's security settings don't allow continuing shared chats. Ask in a chat of your own.", "Pengaturan keamanan tim Anda tidak mengizinkan obrolan bersama dilanjutkan. Tanyakan di obrolan Anda sendiri.", "チームのセキュリティ設定により、共有チャットは続けられません。自分のチャットで質問してください。", "La configuración de seguridad de su equipo no permite continuar chats compartidos. Pregunte en un chat propio.", "你团队的安全设置不允许继续共享对话。请在你自己的对话中提问。"),
  /** a save of a chat's file where it cannot be edited (chat/chat-file-edit.ts): a project chat, the trash, not text */
  chatFileReadOnly: t('이 파일은 여기서 고칠 수 없어요. 내려받아서 고쳐 주세요.', "This file can't be edited here. Download it to edit it.", 'Berkas ini tidak bisa diedit di sini. Unduh untuk mengeditnya.', 'このファイルはここでは編集できません。ダウンロードして編集してください。', 'Este archivo no se puede editar aquí. Descárguelo para editarlo.', '这个文件不能在这里编辑。请下载后编辑。'),
  /** DELETE of a thread reply while the chat is read-only for safe operations (or is confidential): threads.ts deleteReply */
  threadReplyDeleteSafeOps: t("이 팀의 보안 설정 때문이거나 기밀 대화라서 답글을 삭제할 수 없어요.", "This reply can't be deleted: your team's security settings don't allow it, or the chat is confidential.", "Balasan ini tidak bisa dihapus: pengaturan keamanan tim Anda tidak mengizinkannya, atau obrolannya rahasia.", "チームのセキュリティ設定、または機密チャットのため、この返信は削除できません。", "Esta respuesta no se puede eliminar: la configuración de seguridad de su equipo no lo permite o el chat es confidencial.", "这条回复无法删除：你团队的安全设置不允许，或者这是保密对话。"),
  // a file uploaded into the person's own folder before the chat was shared (now a computer file goes into the project
  // folder: uploads/shared-chat.ts)
  sharedChatUpload: t('이 채팅이 공유되기 전에 올린 파일은 내 폴더에 있어서 프로젝트 멤버가 볼 수 없어요. 그래서 보내지 않았어요. 첨부를 빼고 다시 붙이면 프로젝트 폴더에 저장돼요.', "A file uploaded before this chat was shared is in your own folder, where the project's members can't see it, so nothing was sent. Remove it and attach it again: it is then saved in the project folder.", 'Berkas yang diunggah sebelum obrolan ini dibagikan ada di folder Anda sendiri, yang tidak bisa dilihat anggota proyek, jadi tidak ada yang dikirim. Hapus lampiran itu dan lampirkan lagi: berkasnya lalu disimpan di folder proyek.', "このチャットが共有される前にアップロードしたファイルは自分のフォルダーにあり、プロジェクトのメンバーは見られないため、送信しませんでした。添付を外してもう一度添付すると、プロジェクトのフォルダーに保存されます。", "Un archivo subido antes de que este chat se compartiera está en su propia carpeta, donde los miembros del proyecto no lo ven, así que no se envió nada. Quítelo y vuelva a adjuntarlo: así se guarda en la carpeta del proyecto.", "这个对话共享前上传的文件在你自己的文件夹里，项目成员看不到它，所以什么都没有发送。请移除它再重新添加：这样它会保存到项目文件夹中。"),
  sharedChatMove: t('공유 채팅은 다른 프로젝트로 옮길 수 없어요.', 'A shared chat cannot be moved to another project.', 'Obrolan bersama tidak bisa dipindahkan ke proyek lain.', "共有チャットは別のプロジェクトに移動できません。", "Un chat compartido no se puede mover a otro proyecto.", "共享对话不能移到其他项目。"),
  sharedChatCreatorOnly: t("공유 채팅의 이름과 답할 AI는 만든 사람만 바꿀 수 있어요.", "Only the person who made a shared chat can rename it or change which AI answers.", "Hanya pembuat obrolan bersama yang bisa mengganti nama atau AI yang menjawab.", "共有チャットの名前と回答するAIを変更できるのは作成した人だけです。", "Solo quien creó un chat compartido puede cambiarle el nombre o la IA que responde.", "只有创建共享对话的人可以重命名它，或更改由哪个AI回答。"),
  sharedChatRunnerOnly: t('질문한 사람만 이 답변을 멈출 수 있어요.', 'Only the person who asked can stop this answer.', 'Hanya orang yang bertanya yang bisa menghentikan jawaban ini.', "この回答を停止できるのは質問した人だけです。", "Solo quien preguntó puede detener esta respuesta.", "只有提问的人可以停止这个回答。"),
  sharedChatOwnMessages: t('공유 채팅에서는 내 메시지만 고치거나 다시 답하게 할 수 있어요.', 'In a shared chat you can edit, or get a new answer to, only your own messages.', 'Di obrolan bersama, Anda hanya bisa mengubah atau meminta jawaban baru untuk pesan Anda sendiri.', "共有チャットで編集や回答の再生成ができるのは、自分のメッセージだけです。", "En un chat compartido solo puede editar sus propios mensajes o pedir una nueva respuesta a ellos.", "在共享对话中，你只能编辑自己的消息，或为自己的消息获取新回答。"),
  sharedChatDeleteNo: t('공유 채팅은 만든 사람이나 프로젝트를 고칠 수 있는 사람만 지울 수 있어요.', 'Only the person who made a shared chat, or someone who can edit its project, can delete it.', 'Hanya pembuat obrolan bersama, atau orang yang bisa mengubah proyeknya, yang bisa menghapusnya.', "共有チャットを削除できるのは、作成した人かプロジェクトを編集できる人だけです。", "Solo quien creó un chat compartido, o quien puede editar su proyecto, puede eliminarlo.", "只有创建共享对话的人，或可以编辑其项目的人，才能删除它。"),
  chatPinsFull: t('상단에 고정은 {n}개까지 할 수 있어요. 고정한 기록 하나를 해제한 뒤 다시 해 주세요.', 'You can pin up to {n} chats. Unpin one first.', 'Anda bisa menyematkan hingga {n} obrolan. Lepas sematan salah satunya dulu.', "固定できるのは{n}件までです。先にどれかの固定を解除してください。", "Puede fijar hasta {n} chats. Deje de fijar uno primero.", "最多可以置顶{n}个对话。请先取消置顶一个。"),
  // pinned conversations (rooms/service.ts pin)
  roomPinsFull: t('상단에 고정은 {n}개까지 할 수 있어요. 고정한 대화 하나를 해제한 뒤 다시 해 주세요.', 'You can pin up to {n} conversations. Unpin one first.', 'Anda bisa menyematkan hingga {n} percakapan. Lepas sematan salah satunya dulu.', "固定できるトークは{n}件までです。先にどれかの固定を解除してください。", "Puede fijar hasta {n} conversaciones. Deje de fijar una primero.", "最多可以置顶{n}个聊天。请先取消置顶一个。"),
  // reactions (rooms/service.ts react): a message carries at most so many different emoji
  roomReactionsFull: t('한 메시지에는 반응을 {n}가지까지 남길 수 있어요. 이미 있는 반응을 눌러 주세요.', 'A message can have up to {n} different reactions. Add yours to one that is there.', 'Satu pesan bisa punya hingga {n} reaksi berbeda. Tambahkan reaksi Anda ke yang sudah ada.', "1つのメッセージに付けられるリアクションは{n}種類までです。すでにあるリアクションを押してください。", "Un mensaje puede tener hasta {n} reacciones distintas. Sume la suya a una que ya esté.", "一条消息最多可以有{n}种不同的表情回应。请在已有的表情上加上你的。"),
  roomPinHidden: t('숨긴 대화는 고정할 수 없어요. 다시 보이게 한 뒤 고정해 주세요.', 'A hidden conversation cannot be pinned. Show it again first.', 'Percakapan yang disembunyikan tidak bisa disematkan. Tampilkan lagi dulu.', "非表示のトークは固定できません。先に再表示してください。", "No se puede fijar una conversación oculta. Vuelva a mostrarla primero.", "隐藏的聊天不能置顶。请先重新显示它。"),
  // list folders (chat/nav-folders.ts): a person's own folders in their lists
  navFoldersFull: t('폴더는 {n}개까지 만들 수 있어요. 안 쓰는 폴더를 지운 뒤 다시 해 주세요.', 'You can have up to {n} folders here. Delete one you no longer use first.', 'Anda bisa punya hingga {n} folder di sini. Hapus dulu folder yang tidak dipakai.', "ここで作れるフォルダーは{n}個までです。使っていないフォルダーを先に削除してください。", "Puede tener hasta {n} carpetas aquí. Elimine primero una que ya no use.", "这里最多可以有{n}个文件夹。请先删除一个不再使用的。"),
  navFolderNameTaken: t('같은 이름의 폴더가 이미 있어요. 다른 이름을 써 주세요.', 'You already have a folder with this name. Try another name.', 'Anda sudah punya folder dengan nama ini. Coba nama lain.', "同じ名前のフォルダーがすでにあります。別の名前にしてください。", "Ya tiene una carpeta con este nombre. Pruebe con otro.", "你已经有同名的文件夹了。请换一个名称。"),
  navFolderFull: t('한 폴더에는 {n}개까지 넣을 수 있어요. 다른 폴더를 써 주세요.', 'A folder can hold up to {n} chats or conversations. Use another folder.', 'Satu folder bisa berisi hingga {n} item. Gunakan folder lain.', "1つのフォルダーに入れられるのは{n}件までです。別のフォルダーを使ってください。", "Una carpeta puede contener hasta {n} elementos. Use otra carpeta.", "一个文件夹最多可以放{n}个对话或聊天。请使用其他文件夹。"),
  navFolderNotInHistory: t('트리나 기록에 있는 채팅만 폴더에 넣을 수 있어요.', 'Only a chat in your Trina history can go in a folder.', 'Hanya obrolan di riwayat Trina Anda yang bisa dimasukkan ke folder.', 'フォルダーに入れられるのは、Trina の履歴にあるチャットだけです。', 'Solo un chat de su historial de Trina se puede poner en una carpeta.', '只有 Trina 记录中的对话才能放进文件夹。'),
  navFolderRoomHidden: t('숨긴 대화는 폴더에 넣을 수 없어요. 다시 보이게 한 뒤 넣어 주세요.', 'A hidden conversation cannot go in a folder. Show it again first.', 'Percakapan yang disembunyikan tidak bisa dimasukkan ke folder. Tampilkan lagi dulu.', "非表示のトークはフォルダーに入れられません。先に再表示してください。", "Una conversación oculta no se puede poner en una carpeta. Vuelva a mostrarla primero.", "隐藏的聊天不能放进文件夹。请先重新显示它。"),
  // conversation categories (rooms/categories.ts): the team's own, made by admins
  roomCategoriesFull: t('카테고리는 {n}개까지 만들 수 있어요. 안 쓰는 카테고리를 지운 뒤 다시 해 주세요.', 'The team can have up to {n} categories. Delete one you no longer use first.', 'Tim bisa punya hingga {n} kategori. Hapus dulu kategori yang tidak dipakai.', "カテゴリーは{n}個まで作れます。使っていないカテゴリーを先に削除してください。", "El equipo puede tener hasta {n} categorías. Elimine primero una que ya no use.", "团队最多可以有{n}个分类。请先删除一个不再使用的。"),
  roomCategoryNameTaken: t('같은 이름의 카테고리가 이미 있어요. 다른 이름을 써 주세요.', 'The team already has a category with this name. Try another name.', 'Tim sudah punya kategori dengan nama ini. Coba nama lain.', "同じ名前のカテゴリーがすでにあります。別の名前にしてください。", "El equipo ya tiene una categoría con este nombre. Pruebe otro nombre.", "团队已有同名分类。请换个名字。"),
  roomCategoryPersonal: t('1:1 대화와 이름 없는 그룹 대화는 카테고리에 넣을 수 없어요. 채널만 넣을 수 있어요.', 'Direct messages cannot go in a category. Only channels can.', 'Pesan langsung tidak bisa dimasukkan ke kategori. Hanya kanal yang bisa.', "ダイレクトメッセージはカテゴリーに入れられません。チャンネルだけです。", "Los mensajes directos no pueden ir en una categoría. Solo los canales.", "私信不能放进分类，只有频道可以。"),
  projectPeopleLegacy: t('이 프로젝트는 프로젝트 폴더 밖에서 만들어져서 멤버 목록이 없어요.', 'This project was made outside Projects, so it has no list of members.', 'Proyek ini dibuat di luar Proyek, jadi tidak punya daftar anggota.', 'このプロジェクトはプロジェクトフォルダーの外で作られたため、メンバーの一覧がありません。', 'Este proyecto se hizo fuera de Proyectos, así que no tiene lista de miembros.', '这个项目是在“项目”之外创建的，所以没有成员列表。'),
  // PATCH /api/projects/:id {shareChats:false} (docs/DECISIONS.md "Team project chats shared by default")
  shareChatsAlways: t("팀 프로젝트의 새 채팅은 언제나 멤버와 공유돼요. 나만 볼 채팅은 시작할 때 '나만 보기'를 켜 주세요.", "A team project's new chats are always shared with its members. To keep a chat to yourself, turn on Only me when you start it.", "Obrolan baru di proyek tim selalu dibagikan dengan anggotanya. Agar obrolan hanya untuk Anda, nyalakan Hanya saya saat memulainya.", "チームプロジェクトの新しいチャットは常にメンバーと共有されます。自分だけのチャットにするには、始めるときに「自分だけ」をオンにしてください。", "Los chats nuevos de un proyecto de equipo siempre se comparten con sus miembros. Para que un chat sea solo suyo, active Solo yo al empezarlo.", "团队项目的新对话总是与成员共享。如果想让对话只有你自己看到，请在开始时打开“仅自己可见”。"),
  sharedProjectPersonal: t('개인 프로젝트의 채팅은 공유할 수 없어요.', 'Chats of a personal project cannot be shared.', 'Obrolan proyek pribadi tidak bisa dibagikan.', "個人プロジェクトのチャットは共有できません。", "Los chats de un proyecto personal no se pueden compartir.", "个人项目的对话不能共享。"),
  sharedProjectSafeOps: t("이 팀의 보안 설정 때문에 채팅을 공유할 수 없어요.", "Your team's security settings don't allow sharing chats.", "Pengaturan keamanan tim Anda tidak mengizinkan berbagi obrolan.", "チームのセキュリティ設定により、チャットは共有できません。", "La configuración de seguridad de su equipo no permite compartir chats.", "你团队的安全设置不允许共享对话。"),
  // an existing chat shared with its project's members (chat/share-chat.ts)
  // a room's side chat (✦ beside a room) holds what the room said: it never goes into a project, nor is it shared
  // (routes/chats.ts updateChat, chat/share-chat.ts; QA TC-1010)
  sideChatNoProject: t('대화 옆에서 연 채팅은 그 대화의 내용을 담고 있어서 프로젝트로 옮길 수 없어요. 새 채팅에서 물어봐 주세요.', "A chat opened beside a conversation holds what was said there, so it can't be moved into a project. Ask in a new chat instead.", 'Obrolan yang dibuka di samping percakapan berisi apa yang dikatakan di sana, jadi tidak bisa dipindahkan ke proyek. Tanyakan di obrolan baru.', "トークの横で開いたチャットにはそのトークの内容が入っているため、プロジェクトに移動できません。新しいチャットで質問してください。", "Un chat abierto junto a una conversación contiene lo que se dijo en ella, así que no se puede mover a un proyecto. Pregunte en un chat nuevo.", "在聊天旁边打开的对话包含该聊天中说过的内容，所以不能移到项目中。请改在新对话中提问。"),
  chatShareSideChat: t('대화 옆에서 연 채팅은 그 대화의 내용을 담고 있어서 프로젝트 멤버와 공유할 수 없어요.', "A chat opened beside a conversation holds what was said there, so it can't be shared with a project's members.", 'Obrolan yang dibuka di samping percakapan berisi apa yang dikatakan di sana, jadi tidak bisa dibagikan dengan anggota proyek.', "トークの横で開いたチャットにはそのトークの内容が入っているため、プロジェクトのメンバーと共有できません。", "Un chat abierto junto a una conversación contiene lo que se dijo en ella, así que no se puede compartir con los miembros de un proyecto.", "在聊天旁边打开的对话包含该聊天中说过的内容，所以不能与项目成员共享。"),
  chatShareNoProject: t('이 채팅은 프로젝트에 있지 않아요. \'공유\'로 사람이나 부서와 공유해 주세요.', 'This chat is not in a project. Use Share to share it with people or groups.', 'Obrolan ini tidak ada di proyek. Gunakan Bagikan untuk membagikannya dengan orang atau grup.', "このチャットはプロジェクトにありません。「共有」から人やグループと共有してください。", "Este chat no está en un proyecto. Use Compartir para compartirlo con personas o grupos.", '这个对话不在项目中。请用“共享”与成员或小组共享。'),
  // chats shared with chosen people and groups (chat/people-share.ts, PUT /api/chats/:id/audience)
  chatSharePeopleInProject: t('프로젝트 안의 채팅은 그 프로젝트 멤버와 공유돼요. \'공유\'로 프로젝트 멤버와 공유해 주세요.', "A chat in a project is shared with the project's members. Use Share to share it with the project's members.", 'Obrolan di dalam proyek dibagikan dengan anggota proyek itu. Gunakan Bagikan untuk membagikannya dengan anggota proyek.', "プロジェクト内のチャットはそのプロジェクトのメンバーと共有されます。「共有」からプロジェクトのメンバーと共有してください。", "Un chat de un proyecto se comparte con los miembros del proyecto. Use Compartir para compartirlo con ellos.", '项目中的对话会与该项目的成员共享。请用“共享”与项目成员共享。'),
  chatSharePersonalProject: t('개인 프로젝트의 채팅은 나만 봐요. 사람들과 공유하려면 채팅을 프로젝트 밖으로 옮겨 주세요.', 'Chats in a personal project stay yours. Move the chat out of the project to share it with people.', 'Obrolan di proyek pribadi tetap milik Anda. Pindahkan obrolan keluar dari proyek untuk membagikannya dengan orang lain.', "個人プロジェクトのチャットは自分だけのものです。人と共有するには、チャットをプロジェクトの外に移動してください。", "Los chats de un proyecto personal son solo suyos. Saque el chat del proyecto para compartirlo con otras personas.", '个人项目中的对话只属于你。要与他人共享，请先把对话移出项目。'),
  chatShareNeedsPeople: t('이 채팅을 공유할 사람이나 부서를 하나 이상 골라 주세요.', 'Choose at least one person or group to share this chat with.', 'Pilih setidaknya satu orang atau grup untuk berbagi obrolan ini.', "このチャットを共有する人またはグループを1つ以上選んでください。", "Elija al menos una persona o un grupo con quien compartir este chat.", '请至少选择一位成员或一个小组来共享这个对话。'),
  chatShareAudienceFull: t('채팅은 사람과 부서를 합쳐 100개까지만 공유할 수 있어요. 먼저 몇 개를 빼 주세요.', 'A chat can be shared with at most 100 people and groups. Remove some first.', 'Obrolan bisa dibagikan dengan paling banyak 100 orang dan grup. Hapus beberapa dulu.', "チャットを共有できるのは人とグループを合わせて100件までです。先にいくつか外してください。", "Un chat se puede compartir con 100 personas y grupos como máximo. Quite algunos primero.", '一个对话最多可以与 100 位成员和小组共享。请先移除一些。'),
  chatShareCreatorOnly: t('이 채팅을 볼 사람은 채팅을 시작한 사람만 바꿀 수 있어요.', 'Only the person who started this chat can change who sees it.', 'Hanya orang yang memulai obrolan ini yang bisa mengubah siapa yang melihatnya.', "このチャットを見られる人を変更できるのは、チャットを始めた人だけです。", "Solo quien empezó este chat puede cambiar quién lo ve.", '只有发起这个对话的人可以更改谁能看到它。'),
  // a guest picked for a chat shared with people (QA TC-6961): by design their one place is a project or a conversation
  chatShareGuest: t('게스트는 공유 채팅에 추가할 수 없어요. 게스트는 초대받은 프로젝트나 대화에서만 함께해요.', "Guests can't be added to a shared chat. A guest works only in the project or conversation they were invited to.", 'Tamu tidak bisa ditambahkan ke chat bersama. Tamu hanya bekerja di proyek atau percakapan tempat mereka diundang.', 'ゲストは共有チャットに追加できません。ゲストは招待されたプロジェクトまたは会話でのみ参加できます。', 'Los invitados no se pueden agregar a un chat compartido. Un invitado solo trabaja en el proyecto o la conversación a la que lo invitaron.', '访客无法添加到共享对话中。访客只能在受邀加入的项目或会话中协作。'),
  chatShareUnknownPerson: t('고른 사람 중 팀에 없는 사람이 있거나, 고를 수 없는 부서가 있어요. 다시 골라 주세요.', "Someone you chose is no longer on the team, or a group can't be picked. Choose again.", 'Seseorang yang Anda pilih sudah tidak ada di tim, atau ada grup yang tidak bisa dipilih. Pilih lagi.', "選んだ人の中にチームにいない人がいるか、選べないグループがあります。もう一度選んでください。", "Alguien que eligió ya no está en el equipo, o hay un grupo que no se puede elegir. Vuelva a elegir.", '你选择的某人已不在团队中，或有无法选择的小组。请重新选择。'),
  chatShareMovePeople: t('공유한 채팅은 프로젝트로 옮길 수 없어요. 프로젝트에서 새 채팅을 시작해 주세요.', "A shared chat can't be moved into a project. Start a new chat in the project instead.", 'Obrolan yang dibagikan tidak bisa dipindahkan ke proyek. Mulai obrolan baru di proyek itu.', "共有したチャットはプロジェクトに移動できません。プロジェクトで新しいチャットを始めてください。", "Un chat compartido no se puede mover a un proyecto. Empiece un chat nuevo en el proyecto.", '已共享的对话不能移入项目。请在项目中开始一个新对话。'),
  // "Leave this chat" (chat/people-share.ts leaveChat; QA TC-7651)
  chatLeaveCreator: t('직접 시작한 채팅에서는 나갈 수 없어요. 필요 없으면 삭제해 주세요.', "You can't leave a chat you started. Delete it if you no longer need it.", 'Anda tidak bisa keluar dari obrolan yang Anda mulai. Hapus jika tidak diperlukan lagi.', "自分で始めたチャットからは退出できません。不要なら削除してください。", "No puede salir de un chat que usted inició. Elimínelo si ya no lo necesita.", "你不能退出自己发起的对话。如果不再需要，请删除它。"),
  chatLeaveNotShared: t('사람들과 공유한 채팅에서만 나갈 수 있어요.', 'You can leave only a chat someone shared with you.', 'Anda hanya bisa keluar dari obrolan yang dibagikan seseorang dengan Anda.', "退出できるのは、誰かがあなたと共有したチャットだけです。", "Solo puede salir de un chat que alguien compartió con usted.", "只能退出别人与你共享的对话。"),
  chatLeaveGroup: t('{groups} 부서를 통해 이 채팅에 들어와 있어요. {name}님에게 부서를 빼 달라고 하거나, 내 목록에서 숨기세요.', "You're in this chat through {groups}. Ask {name} to take the group out, or hide the chat from your list.", 'Anda ada di obrolan ini melalui {groups}. Minta {name} mengeluarkan grup itu, atau sembunyikan obrolan dari daftar Anda.', "{groups}を通じてこのチャットに参加しています。{name}さんにグループを外してもらうか、自分の一覧から非表示にしてください。", "Está en este chat a través de {groups}. Pida a {name} que quite el grupo o oculte el chat de su lista.", "你是通过 {groups} 在这个对话中的。请让 {name} 移除该群组，或从你的列表中隐藏此对话。"),
  chatHideCreator: t('직접 시작한 채팅은 목록에서 숨길 수 없어요. 필요 없으면 삭제해 주세요.', "A chat you started can't be hidden from your list. Delete it if you no longer need it.", 'Obrolan yang Anda mulai tidak bisa disembunyikan dari daftar. Hapus jika tidak diperlukan lagi.', "自分で始めたチャットはリストから非表示にできません。不要なら削除してください。", "Un chat que usted empezó no se puede ocultar de su lista. Elimínelo si ya no lo necesita.", '你发起的对话不能从列表中隐藏。如果不再需要，请删除它。'),
  // a My files attachment in a chat shared with people that could not go in as a copy (chat/attach-copies.ts, QA TC-7286)
  attachCopyFailed: t('첨부한 내 파일을 이 채팅에 넣지 못했어요. 파일이 아직 있는지 확인하고 다시 보내 주세요.', "Your attached file couldn't be added to this chat. Check that it's still there and send again.", 'File yang Anda lampirkan tidak bisa ditambahkan ke obrolan ini. Pastikan file masih ada, lalu kirim lagi.', '添付したファイルをこのチャットに追加できませんでした。ファイルがまだあるか確認して、もう一度送信してください。', 'No se pudo añadir a este chat el archivo que adjuntó. Compruebe que sigue ahí y vuelva a enviarlo.', '没能把你附加的文件放进这个对话。请确认文件还在，然后重新发送。'),
  attachCopyTooBig: t('첨부한 내 파일이 너무 커서 이 채팅에 넣을 수 없어요(50MB까지). 더 작은 파일을 보내 주세요.', "Your attached file is too big to add to this chat (up to 50 MB). Send a smaller file.", 'File yang Anda lampirkan terlalu besar untuk ditambahkan ke obrolan ini (maksimal 50 MB). Kirim file yang lebih kecil.', '添付したファイルが大きすぎて、このチャットに追加できません（50MBまで）。小さいファイルを送ってください。', 'El archivo que adjuntó es demasiado grande para añadirlo a este chat (hasta 50 MB). Envíe uno más pequeño.', '你附加的文件太大，无法放进这个对话（最大 50 MB）。请发送更小的文件。'),
  chatShareSafeOps: t("이 팀의 보안 설정 때문이거나 기밀 대화라서 공유할 수 없어요.", "This chat can't be shared: your team's security settings don't allow it, or the chat is confidential.", "Obrolan ini tidak bisa dibagikan: pengaturan keamanan tim tidak mengizinkannya, atau obrolannya rahasia.", "チームのセキュリティ設定、または機密チャットのため、共有できません。", "Este chat no se puede compartir: la configuración de seguridad de su equipo no lo permite o el chat es confidencial.", "这个对话无法共享：你团队的安全设置不允许，或者这是保密对话。"),
  chatShareAlready: t('이미 프로젝트 멤버와 공유한 채팅이에요.', "This chat is already shared with the project's members.", 'Obrolan ini sudah dibagikan dengan anggota proyek.', "このチャットはすでにプロジェクトのメンバーと共有されています。", "Este chat ya está compartido con los miembros del proyecto.", "这个对话已经与项目成员共享。"),
  chatShareScheduled: t('예약 작업이 만든 채팅은 공유할 수 없어요.', 'A chat made by a scheduled task cannot be shared.', 'Obrolan yang dibuat oleh tugas terjadwal tidak bisa dibagikan.', "定期タスクが作成したチャットは共有できません。", "Un chat creado por una tarea programada no se puede compartir.", "定时任务创建的对话不能共享。"),
  chatShareBusy: t('답변이 아직 진행 중이에요. 끝난 뒤에 공유해 주세요.', 'An answer is still in progress. Share the chat once it is done.', 'Jawaban masih berjalan. Bagikan obrolan setelah selesai.', "まだ回答中です。終わってから共有してください。", "Aún hay una respuesta en curso. Comparta el chat cuando termine.", "回答还在进行中。完成后再共享对话。"),
  chatShareHidden: t('이 채팅이 읽은 대화의 예전 답 중에 프로젝트 멤버 일부에게 가려진 것이 있어 공유할 수 없어요.', "This chat cannot be shared: it used an earlier answer in a conversation that some of the project's members cannot see.", 'Obrolan ini tidak bisa dibagikan: obrolan ini memakai jawaban sebelumnya di percakapan yang tidak bisa dilihat sebagian anggota proyek.', "このチャットは共有できません。プロジェクトの一部のメンバーには表示されない、トークの以前の回答を使っています。", "Este chat no se puede compartir: usó una respuesta anterior de una conversación que algunos miembros del proyecto no pueden ver.", "这个对话无法共享：它用到了聊天中之前的一个回答，而项目的部分成员看不到那个回答。"),
  // the read card (docs/DECISIONS.md "People who see a shared chat later: nothing new is hidden"): what it finds stays in
  // the chat for everyone who sees it, people who get access later included
  sharedReadConfirm: t('AI가 {sources}을(를) 읽으려고 해요. 이 채팅을 보는 {n}명 중 {m}명은 이곳을 열 수 없어요. 읽으면 찾은 내용이 이 채팅에 남아, 나중에 볼 수 있게 되는 사람을 포함해 이 채팅을 보는 모두가 보게 돼요.',
    "The AI wants to read {sources}. {m} of the {n, plural, one {# person} other {# people}} who see this chat can't open it. If it reads it, what it finds stays in this chat for everyone who sees the chat, including people who get access later.",
    'AI ingin membaca {sources}. {m} dari {n} orang yang melihat obrolan ini tidak bisa membukanya. Jika dibaca, apa yang ditemukan tetap ada di obrolan ini untuk semua orang yang melihatnya, termasuk orang yang mendapat akses nanti.',
    "AIが{sources}を読もうとしています。このチャットを見る{n}人のうち{m}人はここを開けません。読むと、見つけた内容はこのチャットに残り、あとからアクセスできるようになる人も含め、このチャットを見る全員が見ることになります。",
    "La IA quiere leer {sources}. {m} de {n, plural, one {la # persona} other {las # personas}} que ven este chat no pueden abrirlo. Si lo lee, lo que encuentre se queda en este chat para todos los que lo ven, incluidas las personas que tengan acceso más adelante.", 'AI想读取{sources}。能看到这个对话的{n, plural, one {#人} other {#人}}中，有{m}人打不开它。如果读取，找到的内容会留在这个对话里，所有能看到这个对话的人都会看到，包括之后获得权限的人。'),
  // a group's skill someone who sees the chat may not use (not in the group: the owner and admins read its folder)
  sharedSkillConfirm: t('AI가 {sources}의 스킬을 쓰려고 해요. 이 채팅을 보는 {n}명 중 {m}명은 이 스킬을 쓸 수 없어요. 쓰면 가져온 내용이 이 채팅에 남아, 나중에 볼 수 있게 되는 사람을 포함해 이 채팅을 보는 모두가 보게 돼요.',
    "The AI wants to use a skill in {sources}. {m} of the {n, plural, one {# person} other {# people}} who see this chat can't use it. If it does, what it brings in stays in this chat for everyone who sees the chat, including people who get access later.",
    'AI ingin memakai skill di {sources}. {m} dari {n} orang yang melihat obrolan ini tidak bisa memakainya. Jika dipakai, apa yang dibawanya tetap ada di obrolan ini untuk semua orang yang melihatnya, termasuk orang yang mendapat akses nanti.',
    "AIが{sources}のスキルを使おうとしています。このチャットを見る{n}人のうち{m}人はこのスキルを使えません。使うと、持ち込んだ内容はこのチャットに残り、あとからアクセスできるようになる人も含め、このチャットを見る全員が見ることになります。",
    "La IA quiere usar una habilidad de {sources}. {m} de {n, plural, one {la # persona} other {las # personas}} que ven este chat no pueden usarla. Si la usa, lo que aporte se queda en este chat para todos los que lo ven, incluidas las personas que tengan acceso más adelante.", 'AI想使用{sources}中的技能。能看到这个对话的{n, plural, one {#人} other {#人}}中，有{m}人不能使用它。如果使用，它带来的内容会留在这个对话里，所有能看到这个对话的人都会看到，包括之后获得权限的人。'),
  // the read card for copy_files into this chat's work folder or its files (QA TC-6939): which files, and that the place
  // they go is seen by everyone in the chat. Its yes is for reading that place in this answer, as every read card's (so it
  // says "read files in"). The names come last, so no particle follows a file name
  sharedCopyWorkConfirm: t('AI가 {sources}에서 파일을 읽어 이 채팅의 작업 폴더로 복사하려고 해요: {files}. 작업 폴더는 나중에 볼 수 있게 되는 사람을 포함해 이 채팅을 보는 모두가 볼 수 있어요. 이 채팅을 보는 {n}명 중 {m}명은 원래 있던 곳을 열 수 없어요.',
    "The AI wants to read files in {sources} and copy them into this chat's work folder: {files}. Everyone who sees this chat can see that folder, including people who get access later. {m} of the {n, plural, one {# person} other {# people}} who see this chat can't open where they are now.",
    'AI ingin membaca berkas di {sources} dan menyalinnya ke folder kerja obrolan ini: {files}. Semua orang yang melihat obrolan ini bisa melihat folder itu, termasuk orang yang mendapat akses nanti. {m} dari {n} orang yang melihat obrolan ini tidak bisa membuka tempat asalnya.',
    "AIが{sources}のファイルを読んで、このチャットの作業フォルダーにコピーしようとしています：{files}。作業フォルダーは、あとからアクセスできるようになる人も含め、このチャットを見る全員が見られます。このチャットを見る{n}人のうち{m}人は元の場所を開けません。",
    "La IA quiere leer archivos de {sources} y copiarlos a la carpeta de trabajo de este chat: {files}. Todos los que ven este chat pueden ver esa carpeta, incluidas las personas que tengan acceso más adelante. {m} de {n, plural, one {la # persona} other {las # personas}} que ven este chat no pueden abrir el lugar donde están ahora.",
    'AI想读取{sources}中的文件并复制到这个对话的工作文件夹：{files}。所有能看到这个对话的人都能看到这个文件夹，包括之后获得权限的人。能看到这个对话的{n, plural, one {#人} other {#人}}中，有{m}人打不开它们原来的位置。'),
  sharedCopyChatConfirm: t('AI가 {sources}에서 파일을 읽어 이 채팅으로 복사하려고 해요: {files}. 나중에 볼 수 있게 되는 사람을 포함해 이 채팅을 보는 모두가 열 수 있어요. 이 채팅을 보는 {n}명 중 {m}명은 원래 있던 곳을 열 수 없어요.',
    "The AI wants to read files in {sources} and copy them into this chat: {files}. Everyone who sees this chat can open them, including people who get access later. {m} of the {n, plural, one {# person} other {# people}} who see this chat can't open where they are now.",
    'AI ingin membaca berkas di {sources} dan menyalinnya ke obrolan ini: {files}. Semua orang yang melihat obrolan ini bisa membukanya, termasuk orang yang mendapat akses nanti. {m} dari {n} orang yang melihat obrolan ini tidak bisa membuka tempat asalnya.',
    "AIが{sources}のファイルを読んで、このチャットにコピーしようとしています：{files}。あとからアクセスできるようになる人も含め、このチャットを見る全員が開けます。このチャットを見る{n}人のうち{m}人は元の場所を開けません。",
    "La IA quiere leer archivos de {sources} y copiarlos a este chat: {files}. Todos los que ven este chat podrán abrirlos, incluidas las personas que tengan acceso más adelante. {m} de {n, plural, one {la # persona} other {las # personas}} que ven este chat no pueden abrir el lugar donde están ahora.",
    'AI想读取{sources}中的文件并复制到这个对话：{files}。所有能看到这个对话的人都能打开它们，包括之后获得权限的人。能看到这个对话的{n, plural, one {#人} other {#人}}中，有{m}人打不开它们原来的位置。'),
  /** ...more than three files: how many */
  sharedCopyCount: t('파일 {n}개', '{n, plural, one {# file} other {# files}}', '{n} berkas', '{n}件のファイル', '{n, plural, one {# archivo} other {# archivos}}', '{n}个文件'),
  // the widening list (POST /api/sharing/widening-answers, chat/widening.ts)
  wideningNotAllowed: t('이 프로젝트의 멤버를 바꿀 수 있는 사람만 볼 수 있어요.', 'Only someone who can change this project\'s members can see this.', 'Hanya orang yang bisa mengubah anggota proyek ini yang bisa melihat ini.', 'このプロジェクトのメンバーを変更できる人だけが見られます。', 'Solo quien puede cambiar los miembros de este proyecto puede ver esto.', '只有能更改这个项目成员的人才能看到这里。'),
  wideningChanged: t('그사이 무언가 바뀌었어요. 목록을 다시 불러와 주세요.', 'Something changed meanwhile. Load the list again.', 'Ada yang berubah sementara itu. Muat ulang daftarnya.', 'その間に何かが変わりました。一覧を読み込み直してください。', 'Algo cambió mientras tanto. Vuelva a cargar la lista.', '在此期间有内容发生了变化。请重新加载列表。'),
  sharedReadYes: t('읽고 공유하기', 'Read and share', 'Baca dan bagikan', "読んで共有する", "Leer y compartir", "读取并共享"),
  sharedReadNo: t('읽지 않기', "Don't read", 'Jangan baca', "読まない", "No leer", "不读取"),
  sharedReadSkipped: t('이 채팅을 보는 모두가 열 수 있는 곳이 아니라서 읽지 않았어요', 'Not read: not everyone who sees this chat can open that place', 'Tidak dibaca: tidak semua orang yang melihat obrolan ini bisa membuka tempat itu', "このチャットを見る全員が開ける場所ではないため、読みませんでした", "No se leyó: no todos los que ven este chat pueden abrir ese lugar", '未读取：不是所有能看到这个对话的人都能打开那个位置'),
  // the save card (docs/decisions/20261118-shared-save-card-wording.md): the AI saves into a place some people who see
  // the chat cannot open, and that place is there already; nothing is read from it, but the name the file gets there
  // shows in the chat (and with it whether a file of that name was there)
  sharedSaveConfirm: t('AI가 {sources}에 파일을 저장하려고 해요. 이 채팅을 보는 {n}명 중 {m}명은 이곳을 열 수 없어서, 저장한 파일도 열 수 없어요. 저장하면 파일이 저장된 이름이 이 채팅을 보는 모두에게 보여서, 같은 이름의 파일이 이미 있었는지도 알 수 있어요.',
    "The AI wants to save a file in {sources}. {m} of the {n, plural, one {# person} other {# people}} who see this chat can't open it, so they won't be able to open the file either. Everyone who sees the chat will see the name it's saved under, which can show whether a file with that name was already there.",
    'AI ingin menyimpan berkas di {sources}. {m} dari {n} orang yang melihat obrolan ini tidak bisa membukanya, jadi mereka juga tidak bisa membuka berkas itu. Semua orang yang melihat obrolan ini akan melihat nama simpanannya, yang bisa menunjukkan apakah berkas dengan nama itu sudah ada di sana.',
    "AIが{sources}にファイルを保存しようとしています。このチャットを見る{n}人のうち{m}人はここを開けないため、保存したファイルも開けません。保存すると、保存されたファイル名がこのチャットを見る全員に表示され、同じ名前のファイルがすでにあったかどうかも分かります。",
    "La IA quiere guardar un archivo en {sources}. {m} de {n, plural, one {la # persona} other {las # personas}} que ven este chat no pueden abrirlo, así que tampoco podrán abrir el archivo. Todos los que ven el chat verán el nombre con el que se guarda, lo que puede mostrar si ya había un archivo con ese nombre.",
    'AI想把文件保存到{sources}。能看到这个对话的{n, plural, one {#人} other {#人}}中，有{m}人打不开那里，所以也打不开这个文件。保存后，所有能看到这个对话的人都会看到它保存时的名称，由此可能看出那里原本是否已有同名文件。'),
  /** ...for a call that can save several files (unzip_file, split_pdf, resize_images: SAVE_CARD_TOOLS 'many') */
  sharedSaveManyConfirm: t('AI가 {sources}에 파일을 저장하려고 해요. 이 채팅을 보는 {n}명 중 {m}명은 이곳을 열 수 없어서, 저장한 파일도 열 수 없어요. 저장하면 파일들이 저장된 이름이 이 채팅을 보는 모두에게 보여서, 같은 이름의 파일이 이미 있었는지도 알 수 있어요.',
    "The AI wants to save files in {sources}. {m} of the {n, plural, one {# person} other {# people}} who see this chat can't open it, so they won't be able to open the files either. Everyone who sees the chat will see the names they're saved under, which can show whether files with those names were already there.",
    'AI ingin menyimpan berkas-berkas di {sources}. {m} dari {n} orang yang melihat obrolan ini tidak bisa membukanya, jadi mereka juga tidak bisa membuka berkas-berkas itu. Semua orang yang melihat obrolan ini akan melihat nama simpanannya, yang bisa menunjukkan apakah berkas dengan nama itu sudah ada di sana.',
    "AIが{sources}にファイルを保存しようとしています。このチャットを見る{n}人のうち{m}人はここを開けないため、保存したファイルも開けません。保存すると、保存されたファイル名がこのチャットを見る全員に表示され、同じ名前のファイルがすでにあったかどうかも分かります。",
    "La IA quiere guardar archivos en {sources}. {m} de {n, plural, one {la # persona} other {las # personas}} que ven este chat no pueden abrirlo, así que tampoco podrán abrir los archivos. Todos los que ven el chat verán los nombres con los que se guardan, lo que puede mostrar si ya había archivos con esos nombres.",
    'AI想把一些文件保存到{sources}。能看到这个对话的{n, plural, one {#人} other {#人}}中，有{m}人打不开那里，所以也打不开这些文件。保存后，所有能看到这个对话的人都会看到它们保存时的名称，由此可能看出那里原本是否已有同名文件。'),
  sharedSaveYes: t('저장하기', 'Save', 'Simpan', "保存する", "Guardar", "保存"),
  sharedSaveNo: t('저장하지 않기', "Don't save", 'Jangan simpan', "保存しない", "No guardar", "不保存"),
  sharedSaveSkipped: t('이 채팅을 보는 모두가 열 수 있는 곳이 아니라서 저장하지 않았어요', 'Not saved: not everyone who sees this chat can open that place', 'Tidak disimpan: tidak semua orang yang melihat obrolan ini bisa membuka tempat itu', "このチャットを見る全員が開ける場所ではないため、保存しませんでした", "No se guardó: no todos los que ven este chat pueden abrir ese lugar", '未保存：不是所有能看到这个对话的人都能打开那个位置'),
  /** a connected service in a shared chat (chat/turn.ts confirmSharedConnection): the card only the asker sees before
   * anything is fetched (docs/decisions/20261118-shared-chat-connections.md) */
  sharedConnectionConfirm: t('AI가 {service}에서 가져온 내용을 이 채팅의 {n}명이 함께 봐요.',
    "What the AI gets from {service} will show to the {n, plural, one {# person} other {# people}} in this chat.",
    'Apa yang AI ambil dari {service} akan terlihat oleh {n} orang di obrolan ini.',
    "AIが{service}から取得した内容は、このチャットの{n}人に表示されます。",
    "Lo que la IA obtenga de {service} se mostrará a {n, plural, one {la # persona} other {las # personas}} de este chat.",
    'AI 从{service}获取的内容会显示给这个对话里的{n}人。'),
  /** ...when a guest sees the chat (someone outside the team) */
  sharedConnectionConfirmGuest: t('AI가 {service}에서 가져온 내용을 이 채팅의 {n}명이 함께 봐요. 여기에는 게스트(팀 밖의 사람) {g}명도 있어요.',
    "What the AI gets from {service} will show to the {n, plural, one {# person} other {# people}} in this chat, including {g, plural, one {a guest (someone outside the team)} other {# guests (people outside the team)}}.",
    'Apa yang AI ambil dari {service} akan terlihat oleh {n} orang di obrolan ini, termasuk {g} tamu (orang di luar tim).',
    "AIが{service}から取得した内容は、ゲスト（チーム外の人）{g}人を含む、このチャットの{n}人に表示されます。",
    "Lo que la IA obtenga de {service} se mostrará a {n, plural, one {la # persona} other {las # personas}} de este chat, {g, plural, one {incluido un invitado (alguien de fuera del equipo)} other {incluidos # invitados (personas de fuera del equipo)}}.",
    'AI 从{service}获取的内容会显示给这个对话里的{n}人，其中包括{g}位访客（团队以外的人）。'),
  /** the one notice before a person's first use of a connection in a shared project or shared chat (chat/turn.ts
   * confirmSharedConnection; docs/decisions/20261123-shared-connector-warning-once.md): one button, shown once */
  sharedConnectionWarn: t('이 채팅의 다른 사람도 {service}에서 가져온 내용을 볼 수 있어요.',
    'Other people in this chat can also see what the AI gets from {service}.',
    'Orang lain di obrolan ini juga bisa melihat apa yang AI ambil dari {service}.',
    "このチャットの他の人も、AIが{service}から取得した内容を見られます。",
    'Las demás personas de este chat también pueden ver lo que la IA obtenga de {service}.',
    '这个对话里的其他人也能看到 AI 从{service}获取的内容。'),
  /** ...when a guest sees the chat (someone outside the team) */
  sharedConnectionWarnGuest: t('이 채팅의 다른 사람도 {service}에서 가져온 내용을 볼 수 있어요. 여기에는 게스트(팀 밖의 사람)도 있어요.',
    'Other people in this chat can also see what the AI gets from {service}, including a guest (someone outside the team).',
    'Orang lain di obrolan ini juga bisa melihat apa yang AI ambil dari {service}, termasuk tamu (orang di luar tim).',
    "このチャットの他の人も、AIが{service}から取得した内容を見られます。ゲスト（チーム外の人）もいます。",
    'Las demás personas de este chat también pueden ver lo que la IA obtenga de {service}, incluido un invitado (alguien de fuera del equipo).',
    '这个对话里的其他人也能看到 AI 从{service}获取的内容，其中包括访客（团队以外的人）。'),
  /** the one notice before a person's first use of their in-app browser in a shared project or shared chat (chat/turn.ts
   * confirmSharedBrowser; docs/decisions/20261126-shared-chat-own-tools.md): one button, Continue, shown once there */
  sharedBrowserWarn: t('이 채팅의 다른 사람도 AI가 내 브라우저에서 가져온 내용을 볼 수 있어요.',
    'Other people in this chat can also see what the AI gets from your browser.',
    'Orang lain di obrolan ini juga bisa melihat apa yang AI ambil dari browser Anda.',
    "このチャットの他の人も、AIがあなたのブラウザーから取得した内容を見られます。",
    'Las demás personas de este chat también pueden ver lo que la IA obtenga de su navegador.',
    '这个对话里的其他人也能看到 AI 从你的浏览器获取的内容。'),
  /** ...when a guest sees the chat (someone outside the team) */
  sharedBrowserWarnGuest: t('이 채팅의 다른 사람도 AI가 내 브라우저에서 가져온 내용을 볼 수 있어요. 여기에는 게스트(팀 밖의 사람)도 있어요.',
    'Other people in this chat can also see what the AI gets from your browser, including a guest (someone outside the team).',
    'Orang lain di obrolan ini juga bisa melihat apa yang AI ambil dari browser Anda, termasuk tamu (orang di luar tim).',
    "このチャットの他の人も、AIがあなたのブラウザーから取得した内容を見られます。ゲスト（チーム外の人）もいます。",
    'Las demás personas de este chat también pueden ver lo que la IA obtenga de su navegador, incluido un invitado (alguien de fuera del equipo).',
    '这个对话里的其他人也能看到 AI 从你的浏览器获取的内容，其中包括访客（团队以外的人）。'),
  /** the same notice when the browser is the person's own Chrome (docs/decisions/20261128-trina-in-chrome.md) */
  sharedBrowserWarnChrome: t('이 채팅의 다른 사람도 AI가 내 Chrome에서 가져온 내용을 볼 수 있어요. 내 Chrome은 내가 로그인한 계정 그대로 열려요.',
    'Other people in this chat can also see what the AI gets from your own Chrome, which is signed in to your accounts.',
    'Orang lain di obrolan ini juga bisa melihat apa yang AI ambil dari Chrome Anda sendiri, yang masuk dengan akun-akun Anda.',
    "このチャットの他の人も、AIがあなた自身のChromeから取得した内容を見られます。Chromeはあなたのアカウントにログインしたままです。",
    'Las demás personas de este chat también pueden ver lo que la IA obtenga de su propio Chrome, que tiene sus cuentas abiertas.',
    '这个对话里的其他人也能看到 AI 从你自己的 Chrome 获取的内容，你的 Chrome 登录着你的账号。'),
  sharedBrowserWarnChromeGuest: t('이 채팅의 다른 사람도 AI가 내 Chrome에서 가져온 내용을 볼 수 있어요. 내 Chrome은 내가 로그인한 계정 그대로 열려요. 여기에는 게스트(팀 밖의 사람)도 있어요.',
    'Other people in this chat can also see what the AI gets from your own Chrome, which is signed in to your accounts, including a guest (someone outside the team).',
    'Orang lain di obrolan ini juga bisa melihat apa yang AI ambil dari Chrome Anda sendiri, yang masuk dengan akun-akun Anda, termasuk tamu (orang di luar tim).',
    "このチャットの他の人も、AIがあなた自身のChromeから取得した内容を見られます。Chromeはあなたのアカウントにログインしたままです。ゲスト（チーム外の人）もいます。",
    'Las demás personas de este chat también pueden ver lo que la IA obtenga de su propio Chrome, que tiene sus cuentas abiertas, incluido un invitado (alguien de fuera del equipo).',
    '这个对话里的其他人也能看到 AI 从你自己的 Chrome 获取的内容，你的 Chrome 登录着你的账号，其中包括访客（团队以外的人）。'),
  /** a shared chat where other people wrote or a guest is among the people: the asker's card before the AI acts in their
   * own browser (chat/turn.ts confirmSharedBrowserChange; docs/decisions/20261126-shared-chat-own-tools.md) */
  sharedBrowserConfirm: t('이 채팅에는 다른 사람이 쓴 메시지가 있어서, AI가 내 브라우저에서 무언가를 하기 전에 먼저 물어봐요. {ai}가 이 작업을 하려고 해요: {what}. 하게 할까요?',
    "Other people wrote in this chat, so the AI asks before it acts in your browser. {ai} wants to do this: {what}. Allow it?",
    'Orang lain menulis di obrolan ini, jadi AI bertanya dulu sebelum bertindak di browser Anda. {ai} ingin melakukan ini: {what}. Izinkan?',
    "このチャットにはほかの人が書いたメッセージがあるため、AIがあなたのブラウザーで操作する前に確認します。{ai}がこの操作をしようとしています：{what}。許可しますか？",
    "Otras personas escribieron en este chat, así que la IA pregunta antes de actuar en su navegador. {ai} quiere hacer esto: {what}. ¿Lo permite?",
    "这个对话里有其他人写的消息，所以 AI 在你的浏览器里操作前会先问你。{ai}想做这件事：{what}。允许吗？"),
  /** the one notice before a person's first use of their desktop terminal in a shared, project-shared or side chat
   * (chat/turn.ts confirmSharedTerminal; docs/decisions/20261201-terminal-shared-heavy-jobs.md): one button, Continue,
   * shown once per person */
  sharedTerminalWarn: t('이 채팅의 다른 사람도 AI가 내 터미널에서 읽고 실행한 내용을 볼 수 있어요.',
    'Other people in this chat can also see what the AI reads from and runs in your terminal.',
    'Orang lain di obrolan ini juga bisa melihat apa yang AI baca dan jalankan di terminal Anda.',
    'このチャットの他の人も、AIがあなたのターミナルで読み取り、実行した内容を見られます。',
    'Las demás personas de este chat también pueden ver lo que la IA lee y ejecuta en su terminal.',
    '这个对话里的其他人也能看到 AI 在你的终端里读取和运行的内容。'),
  /** ...when a guest sees the chat (someone outside the team) */
  sharedTerminalWarnGuest: t('이 채팅의 다른 사람도 AI가 내 터미널에서 읽고 실행한 내용을 볼 수 있어요. 여기에는 게스트(팀 밖의 사람)도 있어요.',
    'Other people in this chat can also see what the AI reads from and runs in your terminal, including a guest (someone outside the team).',
    'Orang lain di obrolan ini juga bisa melihat apa yang AI baca dan jalankan di terminal Anda, termasuk tamu (orang di luar tim).',
    'このチャットの他の人も、AIがあなたのターミナルで読み取り、実行した内容を見られます。ゲスト（チーム外の人）もいます。',
    'Las demás personas de este chat también pueden ver lo que la IA lee y ejecuta en su terminal, incluido un invitado (alguien de fuera del equipo).',
    '这个对话里的其他人也能看到 AI 在你的终端里读取和运行的内容，其中包括访客（团队以外的人）。'),
  /** the browser's name where a list names it beside connections (Settings › Allowed for Trina: its one shared notice) */
  browserName: t('브라우저', 'Browser', 'Browser', "ブラウザー", 'Navegador', '浏览器'),
  /** a team file the asker's call would send in a shared chat, after their no on the file read card (chat/turn.ts
   * confirmSharedAttach): the call's step, and what the AI says */
  sharedAttachSkipped: t('그 파일은 이 채팅 사람 중 일부가 열 수 없어서, 보내지 않았어요.',
    "Not sent: some people in this chat can't open that file.",
    'Tidak dikirim: sebagian orang di obrolan ini tidak bisa membuka berkas itu.',
    "このチャットの一部の人がそのファイルを開けないため、送りませんでした。",
    'No se envió: algunas personas de este chat no pueden abrir ese archivo.',
    '未发送：这个对话里有些人打不开那个文件。'),
  sharedConnectionContinue: t('계속', 'Continue', 'Lanjutkan', "続ける", 'Continuar', '继续'),
  sharedConnectionOnce: t('허용', 'Allow', 'Izinkan', "許可", "Permitir", "允许"),
  // the dev environment's login card (devenv/tool.ts: a command that can use a login after teammates changed files):
  // the label of its list of those changes (chat/tools.ts boxShellTool confirm)
  devLoginChanges: t('바뀐 파일', 'Changes', 'Perubahan', "変更されたファイル", "Cambios", "更改的文件"),
  /** Always for good (docs/decisions/20261122-connector-always-allow.md): every shared chat, until removed in Settings */
  sharedConnectionAlwaysAll: t('항상 허용', 'Always allow', 'Selalu izinkan', "常に許可", "Permitir siempre", "始终允许"),
  /** "<connector> 전체 항상 허용" (docs/decisions/20261123-one-always-allow.md): every tool of the connection, for good */
  connectorAllAlways: t('{service} 전체 항상 허용', 'Always allow all of {service}', 'Selalu izinkan semua {service}', "{service}をすべて常に許可", "Permitir siempre todo {service}", "始终允许{service}的全部工具"),
  sharedConnectionAlwaysNote: t('항상 허용: 앞으로 공유 채팅에서는 {service} 내용을 묻지 않고 함께 보여 줘요. 설정에서 지울 수 있어요.',
    'Always allow: from now on, in shared chats, what the AI gets from {service} shows to the people in the chat without asking. You can remove it in Settings.',
    'Selalu izinkan: mulai sekarang, di obrolan bersama, apa yang AI ambil dari {service} terlihat oleh orang di obrolan tanpa bertanya. Anda bisa menghapusnya di Pengaturan.',
    "常に許可：今後は共有チャットで、AIが{service}から取得した内容を確認なしでチャットの人に表示します。設定で削除できます。",
    "Permitir siempre: a partir de ahora, en los chats compartidos, lo que la IA obtenga de {service} se muestra a las personas del chat sin preguntar. Puede quitarlo en Configuración.",
    '始终允许：从现在起，在共享对话中，AI 从{service}获取的内容会直接显示给对话里的人，不再询问。你可以在设置中移除。'),
  /** the line added under it for "<connector> 전체 항상 허용" (chat/turn.ts sharedNote: left out when both pass 300 characters) */
  sharedConnectionAllNote: t('전체 항상 허용: 모든 도구도 모든 대화에서 묻지 않고 써요.', 'Always allow all: every tool of it also runs without asking, in every chat.', 'Selalu izinkan semua: semua alatnya juga dipakai tanpa bertanya, di semua obrolan.', "すべて常に許可：すべてのツールもすべての会話で確認なしで使います。", "Permitir siempre todo: todas sus herramientas también se usan sin preguntar, en cada chat.", '始终允许全部工具：它的所有工具在每个对话中也都不再询问。'),
  sharedConnectionCancel: t('안 함', 'Don’t allow', 'Jangan izinkan', "許可しない", "No permitir", "不允许"),
  sharedScopeMine: t('내 개인 폴더', 'your personal folder', 'folder pribadi Anda', "自分の個人フォルダー", "su carpeta personal", "你的个人文件夹"),
  sharedScopeOther: t('이 채팅에서 다른 사람이 연 곳', 'a place someone else opened in this chat', 'tempat yang dibuka orang lain di obrolan ini', "このチャットでほかの人が開いた場所", "un lugar que otra persona abrió en este chat", "其他人在这个对话中打开的位置"),
  sharedAnswerFailed: t('답을 마치지 못했어요.', 'The answer did not finish.', 'Jawaban tidak selesai.', "回答を完了できませんでした。", "La respuesta no terminó.", "回答没有完成。"),
  /** added by the server at the end of an API engine answer whose step failed while the answer does not say so
   * (engine/api-honest.ts failedStepsNote); {names}: the steps' own words ("Save"), never the AI's text */
  apiStepFailed: t('한 단계가 제대로 되지 않았어요: {names}.', "One step didn't work: {names}.", 'Satu langkah tidak berhasil: {names}.', "うまくいかなかったステップがあります：{names}。", "Un paso no funcionó: {names}.", "有一个步骤没有成功：{names}。"),
  apiStepsFailed: t('몇 단계가 제대로 되지 않았어요: {names}.', "Some steps didn't work: {names}.", 'Beberapa langkah tidak berhasil: {names}.', "いくつかのステップがうまくいきませんでした：{names}。", "Algunos pasos no funcionaron: {names}.", "有几个步骤没有成功：{names}。"),
} satisfies Record<string, T>

/** How the person's AI is named on a card: 트리나 where the product is named after its AI (PRODUCT_NAMED_AFTER_AI),
 * else the plain word. */
export function aiCalled(locale: Locale): string {
  return tr(PRODUCT_NAMED_AFTER_AI ? 'aiOwnName' : 'aiPlainName', locale)
}

/** What a kind's "Always allow" covers, in the words of cardAlwaysNoteKind's {what} (a time: "before it …" / "…할 때"):
 * every card kind without a line of its own in chat/always-allow.ts KIND_NOTE (tests/unit/b-always-allow.test.ts). */
export const ALWAYS_WHAT = {
  room_change: t('트리나가 대화를 읽은 뒤 파일을 바꿀 때', 'before it changes files after reading conversations', 'sebelum mengubah file setelah membaca percakapan', '会話を読んだ後にファイルを変えるとき', 'antes de cambiar archivos tras leer conversaciones', '在读过聊天后修改文件时'),
  remember: t('기억해 둘 내용을 저장할 때', 'before it remembers something', 'sebelum mengingat sesuatu', '何かを覚えておくとき', 'antes de recordar algo', '在记住内容时'),
  shared_read: t('공유 대화에서 일부 사람이 못 여는 곳을 읽을 때', 'before it reads, in a shared chat, a place not everyone there can open', 'sebelum membaca, di obrolan bersama, tempat yang tidak bisa dibuka semua orang di sana', '共有チャットで一部の人が開けない場所を読むとき', 'antes de leer, en un chat compartido, un lugar que no todos allí pueden abrir', '在共享聊天中读取并非所有人都能打开的位置时'),
  shared_save: t('공유 대화에서 일부 사람이 못 여는 곳에 저장할 때', 'before it saves, in a shared chat, where not everyone there can open it', 'sebelum menyimpan, di obrolan bersama, di tempat yang tidak bisa dibuka semua orang di sana', '共有チャットで一部の人が開けない場所に保存するとき', 'antes de guardar, en un chat compartido, donde no todos allí pueden abrirlo', '在共享聊天中保存到并非所有人都能打开的位置时'),
  skill_files: t('스킬을 옮기거나 복사하거나 이름을 바꿀 때', 'before it moves, copies or renames skills', 'sebelum memindahkan, menyalin, atau mengganti nama skill', 'スキルを移動・コピー・名前変更するとき', 'antes de mover, copiar o renombrar habilidades', '在移动、复制或重命名技能时'),
  skill_save: t('팀 스킬이나 규칙을 저장할 때', 'before it saves team skills and rules', 'sebelum menyimpan skill dan aturan tim', 'チームスキルやルールを保存するとき', 'antes de guardar habilidades y reglas del equipo', '在保存团队技能和规则时'),
  delete_files: t('파일을 휴지통으로 옮길 때', 'before it moves files to the trash', 'sebelum memindahkan file ke tempat sampah', 'ファイルをゴミ箱に移動するとき', 'antes de mover archivos a la papelera', '在把文件移到回收站时'),
  project_members: t('프로젝트 멤버를 바꿀 때', 'before it changes project members', 'sebelum mengubah anggota proyek', 'プロジェクトのメンバーを変えるとき', 'antes de cambiar los miembros de un proyecto', '在更改项目成员时'),
  video: t('크레딧을 쓰는 AI 영상을 만들 때', 'before it makes AI videos that use credits', 'sebelum membuat video AI yang memakai kredit', 'クレジットを使うAI動画を作るとき', 'antes de crear videos con IA que usan créditos', '在制作消耗点数的AI视频时'),
  big_download: t('1GB 넘는 파일을 내려받을 때', 'before it downloads files over 1 GB', 'sebelum mengunduh file di atas 1 GB', '1GBを超えるファイルをダウンロードするとき', 'antes de descargar archivos de más de 1 GB', '在下载超过1GB的文件时'),
  share_files: t('내 파일을 사람들에게 공유할 때', 'before it shares your files with people', 'sebelum membagikan file Anda kepada orang lain', 'あなたのファイルを人に共有するとき', 'antes de compartir sus archivos con personas', '在把你的文件共享给别人时'),
  bulk_files: t('프로젝트 폴더에 새 파일을 많이 둘 때', 'before it keeps many new files in a project folder', 'sebelum menyimpan banyak file baru di folder proyek', 'プロジェクトフォルダーに新しいファイルをたくさん置くとき', 'antes de dejar muchos archivos nuevos en una carpeta de proyecto', '在项目文件夹中保留大量新文件时'),
  dev_login: t('팀원이 파일을 바꾼 뒤 개발 환경에서 로그인을 쓰는 명령을 실행할 때', 'before it runs a dev environment command that can use a login after teammates changed files', 'sebelum menjalankan perintah lingkungan pengembangan yang dapat memakai login setelah rekan tim mengubah file', 'チームメイトがファイルを変更した後、開発環境でログインを使うコマンドを実行するとき', 'antes de ejecutar en el entorno de desarrollo un comando que puede usar un inicio de sesión después de que sus compañeros cambiaran archivos', '在队友更改文件后，于开发环境中运行可能使用登录的命令时'),
} as const

/** What a card auto mode approved did, for its step (autoModeStep's {what}); only the kinds AUTO_KINDS lets go. */
export const AUTO_WHAT = {
  big_download: t('1GB 넘는 파일 내려받기', 'download a file over 1 GB', 'mengunduh file di atas 1 GB', '1GBを超えるファイルのダウンロード', 'descargar un archivo de más de 1 GB', '下载超过1GB的文件'),
  bulk_files: t('새 파일을 프로젝트 폴더에 두기', 'keep the new files in the project folder', 'menyimpan file baru di folder proyek', '新しいファイルをプロジェクトフォルダーに置く', 'dejar los archivos nuevos en la carpeta del proyecto', '把新文件留在项目文件夹中'),
  save_wider: t('더 많은 사람이 보는 곳에 내 파일로 만든 것 저장', 'save what was made from your files where more people see it', 'menyimpan hasil dari file Anda di tempat yang dilihat lebih banyak orang', 'あなたのファイルから作ったものを、より多くの人が見る場所に保存', 'guardar lo hecho con sus archivos donde más personas lo ven', '把用你的文件做成的内容保存到更多人能看到的位置'),
  move_files: t('내 파일 옮기기·복사·이름 바꾸기', 'move, copy or rename your files', 'memindahkan, menyalin, atau mengganti nama file Anda', 'あなたのファイルの移動・コピー・名前変更', 'mover, copiar o renombrar sus archivos', '移动、复制或重命名你的文件'),
  skill_files: t('내 스킬 옮기기·복사·파일 바꾸기', 'move, copy or change files of your own skills', 'memindahkan, menyalin, atau mengubah file skill Anda sendiri', '自分のスキルの移動・コピー・ファイル変更', 'mover, copiar o cambiar archivos de sus propias habilidades', '移动、复制或更改你自己的技能文件'),
} as const

export function tr(key: keyof typeof TEXT, locale: Locale, vars: Record<string, string> = {}): string {
  // a count first ("{n, plural, one {# person} other {# people}}", shared/src/plural.ts), no second honorific after a
  // name that has one ("{by} 님" with 대표님, shared/src/honorific.ts), then the plain values
  let s = dropDoubleHonorifics(fillPlurals(TEXT[key][locale] ?? TEXT[key].en, vars, locale), vars)
  // a Korean particle mark right after a value ("{sources}을(를)") in the form the value takes when read aloud, as the
  // web app's format does (shared/src/ko-particle.ts): "내 개인 폴더를", never "폴더을(를)" (QA TC-6940)
  if (locale === 'ko') s = s.replace(PARTICLE_AFTER, (all, k: string, close: string, mark: string) => (vars[k] === undefined ? all : `{${k}}${close}${koParticle(vars[k]!, mark)}`))
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(v)
  return s
}

/** Engine error -> message.error. Persist the reason as well as the localized fallback for older clients. */
export function engineError(reason: ChatErrorReason, locale: Locale, retryAfter?: number, status?: number): ApiErrorBody {
  const text = CHAT_ERROR_MESSAGES[reason]
  // the provider's HTTP status (API engine) goes with the error for diagnostics (params.status), never into its words:
  // the person reads what happened and who to tell (docs/DECISIONS.md "Plain words in errors, cards and steps")
  const withStatus = status !== undefined && Number.isInteger(status)
  return { code: text.code, message: text[locale], params: { reason, ...(withStatus ? { status } : {}) }, ...(retryAfter !== undefined ? { retryAfter } : {}) }
}

/** The launcher ended the turn at a Linux limit (LaunchEvent exit.signal "oom" | "disk_limit", shared/src/engine.ts):
 * the answer's error, with the plan's number when there is a plan (system/limits.ts; without one the launcher
 * derives the limit from the machine, which the server does not know). payload_too_large: the work was too big for
 * one answer, like a too long conversation; params.reason tells the two apart. null for any other end. */
export function turnLimitError(signal: unknown, locale: Locale, limits: { turnMemoryMiB: number | null; turnDiskMiB: number | null }): ApiErrorBody | null {
  if (signal === 'oom') {
    const mb = limits.turnMemoryMiB
    return { code: 'payload_too_large', message: mb ? tr('errTurnMemoryPlan', locale, { mb: String(mb) }) : tr('errTurnMemory', locale), params: { reason: 'turn_memory_limit', ...(mb ? { limitMiB: mb } : {}) } }
  }
  if (signal === 'disk_limit') {
    const mb = limits.turnDiskMiB
    return { code: 'payload_too_large', message: mb ? tr('errTurnDiskPlan', locale, { mb: String(mb) }) : tr('errTurnDisk', locale), params: { reason: 'turn_disk_limit', ...(mb ? { limitMiB: mb } : {}) } }
  }
  return null
}

/** Short human label of a tool step ("Search "invoice" · finance/"). Never the raw input. The words live in
 * shared/src/step-labels.ts, where the web app reads them to redraw old steps in the language on screen. */
export { stepLabel } from '@mycel/shared'

/** Words that name the asker's own folder itself in their message, in every language (chat/turn.ts sharedOutput: a new
 * file stays in their own folder when they asked for it there, QA TC-7279) */
const OWN_FOLDER_TEXT = t('내 파일|내 폴더|내파일|내폴더', 'my files|my folder', 'file saya|folder saya', 'マイファイル|自分のファイル', 'mis archivos|mi carpeta', '我的文件')
export const OWN_FOLDER_WORDS: readonly string[] = Object.values(OWN_FOLDER_TEXT).flatMap((x) => String(x).split('|'))
