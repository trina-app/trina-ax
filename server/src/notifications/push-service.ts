import crypto from 'node:crypto'
import path from 'node:path'
import type { z } from 'zod'
import type { Database } from 'bun:sqlite'
import { plainLabel, PUSH_KEY_REASON, type PushDeviceInput, type PushDeviceLabel, type PushDeviceLabelInput, type PushDeviceRemoveInput, type PushSubscriptionInput, type PushEventType } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { newId } from '../db'
import { HttpError } from '../http/errors'
import { Vault } from '../credentials/vault'
import { getUser } from '../auth/users'
import { teamDefaultLocale } from '../admin/settings'
import { PHONE_TAKEN, pushMessages, TEXT } from './text'
import { eventEnabled, getPreferences, pushEventEnabled } from './preferences'
import { onPushCancellation, cancelPushUser, pushPathOf } from './push-events'
import { noticeWanted } from '../rooms/alerts'
import { handoverPushWanted } from '../admin/handover-notices'
import { messageText, roomNoticeOut, type Msg as RoomMsg } from '../rooms/inbox'
import { pushPreview, type PreviewFile } from './push-preview'
import { chatThreadLabel } from '../chat/threads'
import { chatAnswerWanted } from './chat-answers'
import { chatShareLabel, chatShareWanted } from './chat-shares'
import { roomAppPushWanted } from '../rooms/apps/notice'
import { fileSharePushWanted } from '../files/share-push'
import { accessRequestPushWanted } from '../chat/access-requests'
import { chatThreadWanted } from '../chat/threads'
import { chatMessageLabel, chatMessageWanted } from '../chat/message-notices'
import { readPushConfig, pushConfigKey, type PushConfig } from './push-config'
import { bounded, createPushTransport, pushFailure, validatePushSubscription, type PushSubscription, type PushTransport } from './push-transport'
import { pushBadge } from './push-badge'
import { pushSecretsLogLine, pushSecretsProblem } from './push-secrets'
import { readNativePushConfig } from './push-gateway-setting'
import { decidePhone, type PhoneDecision } from './away'
import { createNativeTransport, labelCode, nativeCode, nativeConfigKey, SYNC_NOTHING_SENT, validNativeDevice, type NativeDevice, type NativePushConfig, type NativeTransport } from './push-native'
import { PUSH_SYNC_CODE, PUSH_SYNC_MAX_CLEAR } from '@mycel/shared/cloud-protocol'
/** config: Web Push (VAPID); native: the push gateway for the phone app. Either may be off; both share one queue.
 * badge: the recipient's count for the phone app's icon at send time (push-badge.ts; null: none sent). */
export interface PushOptions {config:()=>PushConfig|null;transport:PushTransport;native:()=>NativePushConfig|null;nativeTransport:NativeTransport;now:()=>number;requestTimeoutMs?:number;badge:(userId:string)=>number|null
/** away.ts: a push to this person's phone app now goes, is cancelled (they are at Trina) or waits for the warm-up */
phoneDecision:(userId:string)=>PhoneDecision&{reason?:string}
/** the transport of silent syncs (syncPhones): the native transport, unless options give their own nativeTransport
 * without this one (tests of the pushes alone): then no syncs */
syncTransport:NativeTransport|null}
/** kind 'native': a phone app device token (migration 243), delivered through the push gateway, not Web Push. */
type Subscription={id:string;user_id:string;session_id:string;secret_enc:string;key_version:number;config_key:string;created_at:string;endpoint_hash:string;kind:'web'|'native';label_hash?:string|null}
type Delivery={notification_id:string;subscription_id:string;attempts:number;expires_at:string;config_key:string}
const TTL_MS=86400_000,MAX_ATTEMPTS=3,MAX_SUBSCRIPTIONS=10
/** A phone follows reads made elsewhere (syncPhones): looked at every SYNC_EVERY_MS, an iPhone's number every
 * SYNC_BADGE_EVERY_MS; at most one silent sync per phone per SYNC_GAP_MS and SYNC_PER_DAY a UTC day, so a burst of reads
 * becomes one push. What was pushed to a phone is kept SYNC_KEEP_MS (a push's day and a margin). */
export const SYNC_EVERY_MS=5_000,SYNC_BADGE_EVERY_MS=15_000,SYNC_GAP_MS=30_000,SYNC_PER_DAY=100,SYNC_PARALLEL=3,SYNC_BUDGET_MS=20_000
const SYNC_KEEP_MS=2*86400_000,SYNC_TTL_S=86400
/** A room message's files for its push line (push-preview.ts): pictures, and a name only for a file kept in the room
 * (never a team-folder file's, room_file_refs: each person sees those by their own access). */
export function roomPreviewFiles(db:Database,messageId:string):PreviewFile[]{
  const rows=db.query('SELECT f.name,f.kind,EXISTS(SELECT 1 FROM room_file_refs rr WHERE rr.room_file_id=f.id) ref FROM room_files f WHERE f.message_id=? ORDER BY f.position,f.rowid').all(messageId) as {name:string;kind:string;ref:number}[]
  return rows.map(r=>({name:r.name,image:r.kind==='image',named:!r.ref}))
}
/** A phone's notification extension asks for at most this many room push titles a minute (the gateway sends a phone at
 * most 20 a minute per team); more get the empty answer. Counted only for the right key, so nobody else can use it up. */
export const LABEL_PER_MINUTE=30
const ID=/^[A-Za-z0-9_-]{1,100}$/,KEY=/^[A-Za-z0-9_-]{43}$/
// compared against when a device has no label key, so the answer takes the same steps (random: no key matches it)
const NO_HASH=crypto.randomBytes(32)
const sha256=(s:string)=>crypto.createHash('sha256').update(s).digest()
const services=new WeakMap<AppContext,PushService>()
/** Where push notices come from: an inbox table and its deliveries table. notification_inbox (migration 208) and room
 * notices (a DM message or an @mention, migration 241: notification_inbox has a fixed event_type list), checked and sent
 * the same way. `only`: what else a notice of that table needs to be pushed (a room notice made inside the person's
 * quiet hours never is, migration 255); `wanted`: asked before and after each send (a room's level may have changed). */
/** `due`: when a new delivery may first go (SQL; the bound `?` is now): an AI chat's answer waits until its push_at */
/** `unread`: which notices count as still to tell (a read one is not pushed), as a condition on the inbox row: the
 * owner's locked password check is pushed even once read, since whoever holds the session could mark it read to stop it */
const SOURCES=[
  {inbox:'notification_inbox',deliveries:'push_deliveries',only:'',unread:'read_at IS NULL',wanted:null,due:'?'},
  {inbox:'room_notices',deliveries:'room_push_deliveries',only:'AND quiet=0',unread:'read_at IS NULL',wanted:noticeWanted,due:'?'},
  // 팀장 넘기기 (migration 270): the lead join (only while its card still holds) and the owner's locked password check
  {inbox:'handover_notices',deliveries:'handover_push_deliveries',only:"AND event_type IN ('owner.lead_joined','owner.reauth_locked')",unread:"(read_at IS NULL OR event_type='owner.reauth_locked')",wanted:handoverPushWanted,due:'?'},
  // an answer in my own AI chat (migration 347): after its wait, only while it is still unseen or its card still open
  {inbox:'chat_answer_notices',deliveries:'chat_answer_push_deliveries',only:'',unread:'read_at IS NULL',wanted:(_db:Database,id:string,_now:number,ctx:AppContext)=>chatAnswerWanted(ctx,id),due:'MAX(?,n.push_at)'},
  // a chat shared with me by name (migration 351; a group's people get the Inbox row alone): while I still see it,
  // outside my quiet hours, with "Chats shared with me" on
  {inbox:'chat_share_notices',deliveries:'chat_share_push_deliveries',only:'AND named=1',unread:'read_at IS NULL',wanted:(_db:Database,id:string,now:number,ctx:AppContext)=>chatShareWanted(ctx,id,now),due:'?'},
  // an app in a room the person manages paused for the day (migration 352): while unread, the app still paused and the
  // person still in its room (rooms/apps/notice.ts)
  {inbox:'room_app_notices',deliveries:'room_app_push_deliveries',only:'',unread:'read_at IS NULL',wanted:(_db:Database,id:string,now:number,ctx:AppContext)=>roomAppPushWanted(ctx,id,now),due:'?'},
  // a file, or several in one press, shared with me by name (migration 356; a group's or the whole team's people get the
  // Inbox row alone): while unread, outside my quiet hours, while a file of it still opens for me; and someone asking to
  // open a file I answer for, while the request waits and I may still answer it. Both with "File sharing" on (migration
  // 358, files/share-push.ts)
  {inbox:'file_share_notices',deliveries:'file_share_push_deliveries',only:"AND ((event_type='file.shared' AND named=1) OR event_type='file.access_requested')",unread:'read_at IS NULL',wanted:(_db:Database,id:string,now:number,ctx:AppContext)=>fileSharePushWanted(ctx,id,now),due:'?'},
  // someone asking to open a chat or project I answer for (migration 411; chat/access-requests.ts): while it waits and I
  // may still answer it, outside my quiet hours, "File sharing" on, at most FILE_REQUEST_PUSHES_PER_DAY a day together
  // with the file requests
  {inbox:'access_request_notices',deliveries:'access_request_push_deliveries',only:"AND event_type='access.requested'",unread:'read_at IS NULL',wanted:(_db:Database,id:string,now:number,ctx:AppContext)=>accessRequestPushWanted(ctx,id,now),due:'?'},
  // a reply in a chat thread I follow (migration 408): after its wait (someone with the thread on screen reads it
  // first), while unread, its reply still there, outside my quiet hours and the thread still mine to see (chat/threads.ts)
  {inbox:'chat_thread_notices',deliveries:'chat_thread_push_deliveries',only:'',unread:'read_at IS NULL',wanted:(_db:Database,id:string,now:number,ctx:AppContext)=>chatThreadWanted(ctx,id,now),due:'MAX(?,n.push_at)'},
  // a person's message in a chat shared with people (migration 436; chat/message-notices.ts): each its own push, as a
  // group chat's in a room; never an answer of Trina's or one made inside quiet hours (quiet); while unread, the room
  // default not "nothing", outside quiet hours, the chat not muted and still mine to see
  {inbox:'chat_message_notices',deliveries:'chat_message_push_deliveries',only:"AND kind='message' AND quiet=0",unread:'read_at IS NULL',wanted:(_db:Database,id:string,now:number,ctx:AppContext)=>chatMessageWanted(ctx,id,now),due:'?'},
  // a people message of a shared chat (migration 484; chat/people-messages.ts): the same rules, by the person's level
  {inbox:'chat_people_notices',deliveries:'chat_people_push_deliveries',only:"AND kind='message' AND quiet=0",unread:'read_at IS NULL',wanted:(_db:Database,id:string,now:number,ctx:AppContext)=>chatMessageWanted(ctx,id,now),due:'?'},
] as const
type Source=typeof SOURCES[number]
export class PushService {
  private readonly o:PushOptions
  private readonly vault:Vault
  private readonly secrets:string
  private stopped=false
  private flight:{abort:AbortController;src:Source;userId:string;sessionId:string;subscriptionId:string;notificationId:string;configKey:string}|null=null
  private work:Promise<void>|null=null
  private timer:ReturnType<typeof setInterval>|null=null
  private unlisten:()=>void
  /** label requests with the right key per device this minute (in memory: a restart forgets it) */
  private labelUse=new Map<string,{since:number;n:number}>()
  constructor(readonly ctx:AppContext,options:Partial<PushOptions>={}){
    const nativeTransport=options.nativeTransport??createNativeTransport({dataDir:ctx.config.dataDir})
    this.o={config:()=>readPushConfig(ctx),transport:createPushTransport(),native:()=>readNativePushConfig(ctx),now:Date.now,badge:userId=>pushBadge(ctx,userId),phoneDecision:userId=>{const d=decidePhone(ctx,userId);return {...d.decision,reason:d.reason}},...options,
      nativeTransport,syncTransport:options.syncTransport!==undefined?options.syncTransport:options.nativeTransport?null:nativeTransport}
    this.secrets=path.join(ctx.config.dataDir,'secrets','push');this.vault=new Vault(this.secrets)
    this.unlisten=onPushCancellation(ctx,scope=>{
      const f=this.flight
      if(f&&(!scope.userId||f.userId===scope.userId)&&(!scope.sessionId||f.sessionId===scope.sessionId)&&!this.eligible(f.src,f.subscriptionId,f.notificationId,f.configKey))f.abort.abort()
    })
  }
  private iso(ms=this.o.now()){return new Date(ms).toISOString()}
  private session(userId:string,sessionId:string){return !!this.ctx.db.query(`SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.user_id=? AND s.expires_at>? AND u.status='active' AND u.deleted_at IS NULL AND u.must_change_password=0 AND s.temp_login=0`).get(sessionId,userId,this.iso())}
  /** a login session that still holds its push rows: not ended or expired, its person neither removed nor switched off */
  private live(userId:string,sessionId:string){return !!this.ctx.db.query(`SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.user_id=? AND s.expires_at>? AND u.status='active' AND u.deleted_at IS NULL`).get(sessionId,userId,this.iso())}
  private requireSession(userId:string,sessionId:string){if(!this.session(userId,sessionId))throw new HttpError('unauthorized')}
  private enabled(userId:string){return !!this.ctx.db.query('SELECT 1 FROM push_preferences WHERE user_id=? AND enabled=1').get(userId)}
  /** config keys rows must carry to be delivered now: the current VAPID key and/or the current gateway address */
  private activeKeys(){const c=this.o.config(),n=this.o.native();return [c?pushConfigKey(c):null,n?nativeConfigKey(n):null].filter((k):k is string=>!!k)}
  settings(userId:string,sessionId:string){
    this.requireSession(userId,sessionId);const c=this.o.config(),n=this.o.native()
    const own=(kind:'web'|'native')=>this.ctx.db.query('SELECT id,config_key FROM push_subscriptions WHERE user_id=? AND session_id=? AND kind=?').get(userId,sessionId,kind) as {id:string;config_key:string}|null
    const sub=own('web'),device=own('native')
    const locale=getUser(this.ctx.db,userId)?.locale??teamDefaultLocale(this.ctx.db)
    // optedOut: the person turned push off; the phone app then does not register again by itself.
    const optedOut=!!this.ctx.db.query('SELECT 1 FROM push_preferences WHERE user_id=? AND enabled=0').get(userId)
    return{configured:!!c,enabled:this.enabled(userId),publicKey:c?.publicKey??null,subscriptionId:c&&sub?.config_key===pushConfigKey(c)?sub.id:null,messages:pushMessages(locale),
      native:{available:!!n,deviceId:n&&device?.config_key===nativeConfigKey(n)?device.id:null,gateway:n?new URL(n.url).host:null},optedOut}
  }
  /** No usable Web Push key, or an unsafe folder for push secrets: an admin's matter, said apart from a passing outage. */
  private keyMissing(){return new HttpError('unavailable',undefined,{params:{reason:PUSH_KEY_REASON}})}
  /** the last folder problem written to the log: said once, again only when it changes or after it was fixed */
  private secretsLogged:string|null=null
  private safeSecrets(create=false){
    const problem=pushSecretsProblem({dataDir:this.ctx.config.dataDir,teamRoot:this.ctx.config.teamRoot,secrets:this.secrets,create})
    // the member's phone hears only "unavailable" (push_key); the cause is the server log's and Admin › System's (QA TC-6929)
    const line=problem?pushSecretsLogLine(problem):null
    if(line!==this.secretsLogged){this.secretsLogged=line;if(line)this.ctx.log.warn(line,{reason:PUSH_KEY_REASON})}
    if(problem)throw this.keyMissing()
  }
  subscribe(userId:string,sessionId:string,input:z.infer<typeof PushSubscriptionInput>){
    this.requireSession(userId,sessionId);if(input.consent!==true)throw new HttpError('validation')
    const config=this.o.config();if(!config)throw this.keyMissing()
    validatePushSubscription(input);this.safeSecrets(true)
    const endpointHash=crypto.createHash('sha256').update(input.endpoint).digest('hex'),configKey=pushConfigKey(config)
    return this.ctx.db.transaction(()=>{
      const other=this.ctx.db.query('SELECT * FROM push_subscriptions WHERE endpoint_hash=?').get(endpointHash) as Subscription|null
      if(other&&(other.user_id!==userId||other.session_id!==sessionId))throw new HttpError('conflict')
      if(other&&other.kind==='web'&&other.config_key===configKey){
        const old=this.vault.decrypt(`${userId}|${sessionId}|${other.id}`,'web-push',other.secret_enc,other.key_version) as PushSubscription
        if(old.endpoint===input.endpoint&&old.keys.p256dh===input.keys.p256dh&&old.keys.auth===input.keys.auth)return{id:other.id}
      }
      const count=this.ctx.db.query('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id=? AND session_id<>?').get(userId,sessionId) as {n:number}
      if(count.n>=MAX_SUBSCRIPTIONS)throw new HttpError('plan_limit')
      this.ctx.db.query('DELETE FROM push_subscriptions WHERE session_id=?').run(sessionId)
      const id=newId(),encrypted=this.vault.encrypt(`${userId}|${sessionId}|${id}`,'web-push',{endpoint:input.endpoint,keys:input.keys})
      this.ctx.db.query('INSERT INTO push_subscriptions(id,user_id,session_id,endpoint_hash,secret_enc,key_version,config_key,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id,userId,sessionId,endpointHash,encrypted.enc,encrypted.keyVersion,configKey,this.iso())
      this.ctx.db.query('INSERT INTO push_preferences(user_id,enabled,enabled_at) VALUES(?,1,?) ON CONFLICT(user_id) DO UPDATE SET enabled=1,enabled_at=CASE WHEN enabled=0 THEN excluded.enabled_at ELSE enabled_at END').run(userId,this.iso())
      return{id}
    })()
  }
  /** The phone app's device token for this login session (the OS permission prompt was the person's consent). A row of
   * another session with the same token is replaced when it is the same person's (a second sign-in, their own
   * reinstall) or its session is over (expired, the account removed or switched off). Another person's live session
   * keeps it (conflict): a phone that changes hands loses its row first, as logout removes it with the session, a team
   * switch removes it with the removal key and the iPhone app signs the kept session out after a reinstall
   * (mobile/src/install.ts), so this is someone using a token that is not theirs (QA TC-201). */
  registerDevice(userId:string,sessionId:string,input:z.infer<typeof PushDeviceInput>){
    this.requireSession(userId,sessionId);if(input.consent!==true)throw new HttpError('validation')
    const config=this.o.native();if(!config)throw new HttpError('unavailable')
    const device=validNativeDevice(input);this.safeSecrets(true)
    const tokenHash=crypto.createHash('sha256').update(`native|${device.platform}|${device.token}`).digest('hex'),configKey=nativeConfigKey(config)
    const removeKey=crypto.randomBytes(32).toString('base64url'),removeHash=crypto.createHash('sha256').update(removeKey).digest('hex')
    // a second key, only for a phone app that shows who and where (push-label-v1): the iPhone app keeps it for its
    // notification extension, the Android app for its messaging service, and each sends only its hash. It reads a room
    // push's title and nothing else (it cannot remove the device); the same key again changes nothing, so a lost answer
    // never leaves the phone with a key the server forgot. On Android it also makes the push data-only (label below)
    const labelHash=input.labelHash&&/^[0-9a-f]{64}$/.test(input.labelHash)?input.labelHash:null
    // a phone app that takes silent syncs (push-sync-v1): it takes notices read elsewhere off its list (syncPhones).
    // push_subscriptions.sync_ok: 0 none, 1 takes syncs (Android: with the ids; an iPhone: its number only), 2 an iPhone
    // that also takes the read notices off Notification Center itself (push-clear-v1), so its syncs carry the ids too
    const syncOk=input.sync===true?(device.platform==='ios'&&input.clear===true?2:1):0
    const result=this.ctx.db.transaction(()=>{
      const other=this.ctx.db.query('SELECT * FROM push_subscriptions WHERE endpoint_hash=?').get(tokenHash) as Subscription|null
      if(other&&other.user_id!==userId&&this.live(other.user_id,other.session_id))throw new HttpError('conflict',PHONE_TAKEN[getUser(this.ctx.db,userId)?.locale??teamDefaultLocale(this.ctx.db)])
      if(other&&other.kind==='native'&&other.user_id===userId&&other.session_id===sessionId&&other.config_key===configKey){
        const old=this.vault.decrypt(`${userId}|${sessionId}|${other.id}`,'native-push',other.secret_enc,other.key_version) as NativeDevice
        // the same device again: a fresh removal key (the app keeps only the latest)
        if(old.environment===device.environment){
          // an app that now takes ids (an update): forget the set already looked at, so its next sync lists every
          // notice read so far (they stayed on the phone while it took the number alone)
          if((other as Subscription&{sync_ok?:number}).sync_ok!==syncOk)this.ctx.db.query('UPDATE push_phone_sync SET digest=NULL,read_mark=NULL WHERE subscription_id=?').run(other.id)
          this.ctx.db.query('UPDATE push_subscriptions SET remove_hash=?,label_hash=?,sync_ok=? WHERE id=?').run(removeHash,labelHash,syncOk,other.id);return{id:other.id,moved:null}
        }
      }
      if(other)this.ctx.db.query('DELETE FROM push_subscriptions WHERE id=?').run(other.id)
      const count=this.ctx.db.query('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id=? AND session_id<>?').get(userId,sessionId) as {n:number}
      if(count.n>=MAX_SUBSCRIPTIONS)throw new HttpError('plan_limit')
      this.ctx.db.query('DELETE FROM push_subscriptions WHERE session_id=?').run(sessionId)
      const id=newId(),encrypted=this.vault.encrypt(`${userId}|${sessionId}|${id}`,'native-push',device)
      this.ctx.db.query("INSERT INTO push_subscriptions(id,user_id,session_id,endpoint_hash,secret_enc,key_version,config_key,created_at,kind,remove_hash,label_hash,sync_ok) VALUES(?,?,?,?,?,?,?,?,'native',?,?,?)").run(id,userId,sessionId,tokenHash,encrypted.enc,encrypted.keyVersion,configKey,this.iso(),removeHash,labelHash,syncOk)
      this.ctx.db.query('INSERT INTO push_preferences(user_id,enabled,enabled_at) VALUES(?,1,?) ON CONFLICT(user_id) DO UPDATE SET enabled=1,enabled_at=CASE WHEN enabled=0 THEN excluded.enabled_at ELSE enabled_at END').run(userId,this.iso())
      return{id,moved:other&&other.user_id!==userId?other.user_id:null}
    })()
    if(result.moved)cancelPushUser(this.ctx,result.moved)
    return{id:result.id,removeKey}
  }
  /** The iPhone app's notification extension (and the Android app's messaging service, which shows the same words) asks what a room push it received says (docs/DECISIONS.md "아이폰 알림의
   * 이름"): who and where, the same title as a browser push (rooms/inbox.ts roomNoticeOut), in the person's language, and
   * the message while the person's messagePreview is on (else the generic line; push-preview.ts: the whole text as one
   * line, what file was sent, never a secret). A person's message in a chat shared with people or a project chat and a
   * reply in a chat thread come as room codes (push-native.ts nativeCode) and are answered the same way
   * (docs/decisions/20261124-push-preview-slack-rule.md). No session: the label key from registration is the proof. Only for a
   * notice of this device's person that was queued for this device, still unread, still wanted by the room's level and
   * still the person's to read (the room left or hidden, the message deleted or a private preview: nothing). A chat
   * shared with the person by name (chat_share_notices, chat-shares.ts) is answered the same way: the sharer's name and
   * a fixed line, never the chat's title, while the person still sees the chat. Every failure gets the same empty
   * answer, and nothing is logged. */
  label(id:string,input:z.infer<typeof PushDeviceLabelInput>):z.infer<typeof PushDeviceLabel>{
    // one way out for every failure, a thrown one too (a busy database, a row gone meanwhile): the same {}
    try{return this.labelOf(id,input)}catch{return{}}
  }
  private labelOf(id:string,input:z.infer<typeof PushDeviceLabelInput>):z.infer<typeof PushDeviceLabel>{
    const none={},db=this.ctx.db,now=this.o.now()
    const row=ID.test(id)?db.query("SELECT id,user_id,session_id,config_key,created_at,label_hash FROM push_subscriptions WHERE id=? AND kind='native'").get(id) as {id:string;user_id:string;session_id:string;config_key:string;created_at:string;label_hash:string|null}|null:null
    const stored=row?.label_hash&&/^[0-9a-f]{64}$/.test(row.label_hash)?Buffer.from(row.label_hash,'hex'):NO_HASH
    const right=crypto.timingSafeEqual(stored,sha256(input.key))
    if(!row?.label_hash||!right||!KEY.test(input.key)||!ID.test(input.notificationId)||!this.admitLabel(row.id,now))return none
    const native=this.o.native()
    if(!native||row.config_key!==nativeConfigKey(native)||!this.session(row.user_id,row.session_id)||!this.enabled(row.user_id))return none
    const locale=getUser(db,row.user_id)?.locale??teamDefaultLocale(db)
    // sent (tried at least once) to this device, so only a notice this phone may have got, and within a push's day.
    // A chat shared with me by name (chat-shares.ts): the sharer's name and a fixed line, never the chat's title
    const share=db.query(`SELECT n.id FROM chat_share_notices n WHERE n.id=? AND n.user_id=? AND n.named=1 AND n.read_at IS NULL AND n.suppressed=0
      AND n.created_at>=? AND n.created_at>? AND EXISTS(SELECT 1 FROM chat_share_push_deliveries d WHERE d.notification_id=n.id AND d.subscription_id=? AND d.attempts>0)`)
      .get(input.notificationId,row.user_id,row.created_at,this.iso(now-TTL_MS),row.id) as {id:string}|null
    if(share){
      if(!pushEventEnabled(getPreferences(db,row.user_id),'chat.shared')||!chatShareWanted(this.ctx,share.id,now))return none
      return chatShareLabel(this.ctx,share.id,locale)??none
    }
    const preview=getPreferences(db,row.user_id).messagePreview
    // a person's message in a chat shared with people or a project chat, and a reply in a chat thread (sent as room codes:
    // push-native.ts nativeCode): who, where and the message, as a room's (docs/decisions/20261124-push-preview-slack-rule.md)
    const sent=(table:string,deliveries:string)=>!!db.query(`SELECT 1 FROM ${table} n WHERE n.id=? AND n.user_id=? AND n.read_at IS NULL AND n.suppressed=0
      AND n.created_at>=? AND n.created_at>? AND EXISTS(SELECT 1 FROM ${deliveries} d WHERE d.notification_id=n.id AND d.subscription_id=? AND d.attempts>0)`)
      .get(input.notificationId,row.user_id,row.created_at,this.iso(now-TTL_MS),row.id)
    if(sent('chat_message_notices','chat_message_push_deliveries')||sent('chat_people_notices','chat_people_push_deliveries')){
      const l=chatMessageLabel(this.ctx,input.notificationId,locale,preview)
      return l&&ID.test(l.roomId)?{title:l.title,body:l.body??TEXT['chat.message'][locale],roomId:l.roomId}:none
    }
    if(sent('chat_thread_notices','chat_thread_push_deliveries')){
      const l=chatThreadLabel(this.ctx,input.notificationId,locale,preview)
      return l&&ID.test(l.roomId)?{title:l.title,body:l.body??TEXT['chat.thread_reply'][locale],roomId:l.roomId,...(ID.test(l.threadId)?{threadId:l.threadId}:{})}:none
    }
    const notice=db.query(`SELECT n.id,n.user_id,n.event_type,n.source_id FROM room_notices n WHERE n.id=? AND n.user_id=? AND n.read_at IS NULL AND n.suppressed=0 AND n.quiet=0
      AND n.created_at>=? AND n.created_at>? AND EXISTS(SELECT 1 FROM room_push_deliveries d WHERE d.notification_id=n.id AND d.subscription_id=? AND d.attempts>0)`)
      .get(input.notificationId,row.user_id,row.created_at,this.iso(now-TTL_MS),row.id) as {id:string;user_id:string;event_type:'room.dm'|'room.mention';source_id:string}|null
    if(!notice||!eventEnabled(getPreferences(db,row.user_id),notice.event_type)||!noticeWanted(db,notice.id,now))return none
    // the Inbox's and a browser push's rule of what the person may still see of the notice's message; its whole text
    // (read only while the preview is on and for a message the whole room sees) for the line
    let msg:RoomMsg|null=null
    const room=roomNoticeOut(db,notice,locale,{preview,text:m=>{msg=m}}),title=room?.label?plainLabel(room.label,120):''
    if(!room||!title||!ID.test(room.id))return none
    // the message while the person's preview is on (never a private message's, never one that may hold a secret; files:
    // what was sent), else the generic line
    const m=msg as RoomMsg|null
    const body=m?pushPreview(this.ctx,{preview,text:messageText(m),files:roomPreviewFiles(db,m.id),writer:m.author_kind==='ai'?null:m.author_id,reader:row.user_id,locale}):null
    return{title,body:body??TEXT[notice.event_type][locale],roomId:room.id,...(room.thread&&ID.test(room.thread)?{threadId:room.thread}:{})}
  }
  /** At most LABEL_PER_MINUTE label answers a minute for one device. */
  private admitLabel(id:string,now:number){
    if(this.labelUse.size>500)for(const [k,v] of this.labelUse)if(now-v.since>=60_000)this.labelUse.delete(k)
    let use=this.labelUse.get(id)
    if(!use||now-use.since>=60_000)use={since:now,n:0}
    if(use.n>=LABEL_PER_MINUTE)return false
    use.n++;this.labelUse.set(id,use);return true
  }
  /** The phone app leaves this team (team switch): no session, the removal key from registration is the proof. Says
   * nothing about whether the device existed. */
  removeDevice(id:string,input:z.infer<typeof PushDeviceRemoveInput>){
    const row=this.ctx.db.query("SELECT user_id,remove_hash FROM push_subscriptions WHERE id=? AND kind='native'").get(id) as {user_id:string;remove_hash:string|null}|null
    const given=crypto.createHash('sha256').update(input.key).digest()
    if(!row?.remove_hash||!crypto.timingSafeEqual(Buffer.from(row.remove_hash,'hex'),given))return
    if(this.ctx.db.query("DELETE FROM push_subscriptions WHERE id=? AND kind='native' AND remove_hash=?").run(id,row.remove_hash).changes)cancelPushUser(this.ctx,row.user_id)
  }
  setEnabled(userId:string,sessionId:string,enabled:boolean,consent?:true){
    this.requireSession(userId,sessionId);if(enabled&&consent!==true)throw new HttpError('validation')
    if(enabled&&!this.o.config()&&!this.o.native())throw new HttpError('unavailable')
    this.ctx.db.transaction(()=>{
      this.ctx.db.query('INSERT INTO push_preferences(user_id,enabled,enabled_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,enabled_at=excluded.enabled_at').run(userId,enabled?1:0,this.iso())
      if(!enabled)this.ctx.db.query('DELETE FROM push_subscriptions WHERE user_id=?').run(userId)
    })();cancelPushUser(this.ctx,userId);return this.settings(userId,sessionId)
  }
  unsubscribe(userId:string,sessionId:string,id:string,kind:'web'|'native'='web'){
    this.requireSession(userId,sessionId)
    if(!this.ctx.db.query('DELETE FROM push_subscriptions WHERE id=? AND user_id=? AND session_id=? AND kind=?').run(id,userId,sessionId,kind).changes)throw new HttpError('not_found')
    cancelPushUser(this.ctx,userId)
  }
  /** Every invocation (including after async DNS) rechecks current DB/config, never an old captured auth object. */
  private eligible(src:Source,id:string,notificationId:string,configKey:string){
    if(this.stopped||!this.activeKeys().includes(configKey))return null
    if(!this.ctx.db.query(`SELECT 1 FROM ${src.deliveries} WHERE subscription_id=? AND notification_id=? AND state IN ('pending','sending')`).get(id,notificationId))return null
    const sub=this.ctx.db.query('SELECT * FROM push_subscriptions WHERE id=? AND config_key=?').get(id,configKey) as Subscription|null
    if(!sub||!this.session(sub.user_id,sub.session_id)||!this.enabled(sub.user_id))return null
    const row=this.ctx.db.query(`SELECT event_type,created_at FROM ${src.inbox} WHERE id=? AND user_id=? AND suppressed=0 AND ${src.unread} ${src.only}`).get(notificationId,sub.user_id) as {event_type:PushEventType;created_at:string}|null
    const prefs=this.ctx.db.query('SELECT enabled_at FROM push_preferences WHERE user_id=?').get(sub.user_id) as {enabled_at:string}|null
    if(!row||row.created_at<sub.created_at||row.created_at<(prefs?.enabled_at??this.iso())||Date.parse(row.created_at)+TTL_MS<=this.o.now()||!pushEventEnabled(getPreferences(this.ctx.db,sub.user_id),row.event_type))return null
    if(src.wanted&&!src.wanted(this.ctx.db,notificationId,this.o.now(),this.ctx))return null
    return{sub,event:row.event_type}
  }
  private enqueue(keys:string[]){
    const db=this.ctx.db,now=this.iso()
    db.query('DELETE FROM push_subscriptions WHERE NOT EXISTS(SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=push_subscriptions.session_id AND s.user_id=push_subscriptions.user_id AND s.expires_at>? AND u.status=\'active\' AND u.deleted_at IS NULL)').run(now)
    // every source reaches every active kind of device: Web Push rows (the VAPID key) and phones (the gateway address)
    for(const src of SOURCES){
    db.query(`UPDATE ${src.deliveries} SET state='pending',lease_until=NULL WHERE state='sending' AND lease_until<=?`).run(now)
    db.query(`UPDATE ${src.deliveries} SET state='failed',lease_until=NULL WHERE state='pending' AND (expires_at<=? OR attempts>=?)`).run(now,MAX_ATTEMPTS)
    db.query(`INSERT INTO ${src.deliveries}(notification_id,subscription_id,next_at,expires_at)
      SELECT n.id,s.id,${src.due},strftime('%Y-%m-%dT%H:%M:%fZ',n.created_at,'+1 day') FROM ${src.inbox} n JOIN push_subscriptions s ON s.user_id=n.user_id
      JOIN push_preferences p ON p.user_id=n.user_id AND p.enabled=1
      WHERE n.suppressed=0 AND ${src.unread.replace(/read_at|event_type/g,(c)=>`n.${c}`)} ${src.only.replace(/quiet|named|\bkind\b/g,(c)=>`n.${c}`)} AND n.created_at>=s.created_at AND n.created_at>=p.enabled_at AND n.created_at>? AND s.config_key IN (?,?)
      AND NOT EXISTS(SELECT 1 FROM ${src.deliveries} d WHERE d.notification_id=n.id AND d.subscription_id=s.id)
      ORDER BY n.created_at,n.id LIMIT 500 ON CONFLICT(notification_id,subscription_id) DO NOTHING`).run(now,this.iso(this.o.now()-TTL_MS),keys[0]??'',keys[1]??'')
    }
  }
  tick():Promise<void>{
    if(this.work)return Promise.all([this.work,this.syncWork]).then(()=>{})
    if(this.stopped)return Promise.resolve()
    this.work=this.dispatch().catch(()=>{this.ctx.log.warn('push dispatch deferred')}).finally(()=>{this.work=null})
    // syncs run beside the real pushes, never in their way (a slow gateway answer to a sync holds no notification)
    this.syncWork??=this.syncPhones().catch(()=>{this.ctx.log.warn('phone sync deferred')}).finally(()=>{this.syncWork=null})
    return Promise.all([this.work,this.syncWork]).then(()=>{})
  }
  private syncWork:Promise<void>|null=null
  /** per phone, the push counter when a real push last reached it; a sync round started before it is stale (iPhone) */
  private pushedAt=new Map<string,number>()
  private pushSeq=0
  private syncedAt=-Infinity
  private badgeAt=-Infinity
  /** Per phone, the notices pushed to it within a push's day (push_phone_ledger) that are read now (on any device), no
   * longer told (suppressed) or deleted: ids only, newest first. The owner's locked password check stays told once
   * read (SOURCES unread), so it is never in it. */
  private readOnPhones(configKey:string):Map<string,string[]>{
    const out=new Map<string,{nid:string;at:string}[]>(),since=this.iso(this.o.now()-TTL_MS)
    for(const src of SOURCES){
      const unread=src.unread.replace(/read_at|event_type/g,(c)=>`n.${c}`)
      const rows=this.ctx.db.query(`SELECT l.subscription_id sid,l.notification_id nid,l.sent_at at FROM push_phone_ledger l
        JOIN push_subscriptions s ON s.id=l.subscription_id AND s.kind='native' AND s.config_key=?
        LEFT JOIN ${src.inbox} n ON n.id=l.notification_id
        WHERE l.src=? AND l.sent_at>? AND (n.id IS NULL OR NOT (n.suppressed=0 AND ${unread}))`).all(configKey,src.inbox,since) as {sid:string;nid:string;at:string}[]
      for(const r of rows){const l=out.get(r.sid);if(l)l.push(r);else out.set(r.sid,[r])}
    }
    return new Map([...out].map(([sid,l])=>[sid,l.sort((x,y)=>y.at.localeCompare(x.at)||y.nid.localeCompare(x.nid)).map((r)=>r.nid)]))
  }
  /** A cheap mark of what the person has read (room and thread positions, AI chats seen, notices read): it moves on
   * every read, so an iPhone's count is worked out again only after one (pushBadge is not cheap). */
  private readMark(userId:string):string{
    const db=this.ctx.db,one=(sql:string)=>{try{return String((db.query(sql).get(userId) as {v:unknown}|null)?.v??'')}catch{return ''}}
    return [
      one('SELECT COALESCE(SUM(last_read_seq),0) v FROM room_members WHERE user_id=?'),
      one('SELECT COALESCE(SUM(last_read_seq),0) v FROM room_thread_follows WHERE user_id=?'),
      one('SELECT MAX(seen_at) v FROM chats WHERE user_id=?'),
      ...[...new Set(SOURCES.map((src)=>src.inbox))].map((t)=>one(`SELECT MAX(read_at) v FROM ${t} WHERE user_id=?`)),
    ].join('|')
  }
  /** After reads on another device: a phone that may still show a notice now read gets one silent sync (no alert, no
   * sound, no text; push-native.ts). Android (an app that said push-sync-v1): every such id of the push day, newest
   * first (the whole set each time, so a sync lost while the phone was offline costs nothing), and it takes them off its
   * tray; only when that set changed. iPhone: its icon number now, only when it went down (a later real push carries a
   * higher one), now or never (ttl 0: a sync never waits at Apple in a real alert's place); an iPhone app that takes
   * the notices off Notification Center itself (sync_ok 2, push-clear-v1) also gets the ids as Android does, when that
   * set changed (with the number only when it went down), an older one never the ids. An iPhone last sent a number above 0 is looked at only after the person read
   * something (readMark). At most one per phone per SYNC_GAP_MS and SYNC_PER_DAY a day; a round sends SYNC_PARALLEL at a
   * time within SYNC_BUDGET_MS, apart from the real pushes (tick), so a slow gateway never holds a notification back.
   * Plan: docs/AGENTS/plan/20261123-0705-phone-badge-sync.md. */
  async syncPhones(){
    const nowMs=this.o.now();if(this.stopped||nowMs-this.syncedAt<SYNC_EVERY_MS)return
    this.syncedAt=nowMs
    const native=this.o.native(),syncTransport=this.o.syncTransport;if(!native||!syncTransport)return
    const key=nativeConfigKey(native),db=this.ctx.db,day=this.iso().slice(0,10),started=performance.now(),roundAt=++this.pushSeq
    db.query('DELETE FROM push_phone_ledger WHERE sent_at<?').run(this.iso(nowMs-SYNC_KEEP_MS))
    const read=this.readOnPhones(key)
    if(nowMs-this.badgeAt>=SYNC_BADGE_EVERY_MS){this.badgeAt=nowMs;for(const r of db.query('SELECT subscription_id sid FROM push_phone_sync WHERE badge>0').all() as {sid:string}[])if(!read.has(r.sid))read.set(r.sid,[])}
    type Job={sid:string;run:()=>Promise<void>}
    const jobs:Job[]=[]
    for(const [sid,all] of read){
      const sub=db.query("SELECT * FROM push_subscriptions WHERE id=? AND kind='native' AND config_key=?").get(sid,key) as (Subscription&{sync_ok:number})|null
      if(!sub||!this.session(sub.user_id,sub.session_id)||!this.enabled(sub.user_id))continue
      const st=db.query('SELECT badge,digest,read_mark,synced_at,day,day_count FROM push_phone_sync WHERE subscription_id=?').get(sid) as {badge:number|null;digest:string|null;read_mark:string|null;synced_at:string|null;day:string|null;day_count:number}|null
      if(st?.synced_at&&Date.parse(st.synced_at)+SYNC_GAP_MS>nowMs)continue
      if(st?.day===day&&st.day_count>=SYNC_PER_DAY)continue
      const digestOf=(ids:string[])=>ids.length?crypto.createHash('sha256').update(ids.join(',')).digest('hex').slice(0,32):null
      // an iPhone: nothing read since its last look and no pushed notice newly read: nothing to work out
      const mark=this.readMark(sub.user_id)
      const setChanged=all.length>0&&digestOf(all)!==st?.digest
      if(st?.read_mark===mark&&!setChanged)continue
      // (the number is written only when given: a real push may have recorded a newer one since the round began)
      const remember=(o:{badge?:number|null;digest?:string|null;count?:boolean})=>db.query(`INSERT INTO push_phone_sync(subscription_id,badge,digest,read_mark,synced_at,day,day_count) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(subscription_id) DO UPDATE SET badge=CASE WHEN ? THEN excluded.badge ELSE push_phone_sync.badge END,digest=excluded.digest,read_mark=excluded.read_mark,synced_at=COALESCE(excluded.synced_at,push_phone_sync.synced_at),
        day=COALESCE(excluded.day,push_phone_sync.day),day_count=CASE WHEN excluded.day IS NULL THEN push_phone_sync.day_count WHEN push_phone_sync.day=excluded.day THEN push_phone_sync.day_count+1 ELSE 1 END`)
        .run(sid,o.badge===undefined?st?.badge??null:o.badge,o.digest===undefined?st?.digest??null:o.digest,mark,o.count?this.iso():null,o.count?day:null,o.count?1:0,o.badge===undefined?0:1)
      let device:NativeDevice
      try{this.safeSecrets();device=this.vault.decrypt(`${sub.user_id}|${sub.session_id}|${sub.id}`,'native-push',sub.secret_enc,sub.key_version) as NativeDevice}catch{continue}
      const ios=device.platform==='ios'
      // Android: only an app that takes syncs (an older one would list an empty notification while open)
      if(!ios&&sub.sync_ok<1){remember({digest:digestOf(all)});continue}
      // the ids (Android, and an iPhone that takes them off itself): as many as fit the gateway's body next to this
      // token (ids are at most 100 characters)
      const ids=!ios||sub.sync_ok===2
      const clear=ids?all.slice(0,Math.min(PUSH_SYNC_MAX_CLEAR,Math.max(0,Math.floor((3000-device.token.length)/103)))):[]
      const digest=digestOf(all)
      let badge=ios?this.o.badge(sub.user_id):null
      // a number only when lower (a higher one comes with the next real push); ids only when the set changed
      const lower=ios&&badge!==null&&st?.badge!=null&&badge<st.badge, newSet=clear.length>0&&digest!==st?.digest
      if(!lower)badge=null
      if(!lower&&!newSet){remember(ios?{digest}:{});continue}
      jobs.push({sid,run:async()=>{
        if(this.stopped||performance.now()-started>SYNC_BUDGET_MS)return
        // an iPhone: a real push may have reached it since the round began (with a higher number): then this sync is
        // stale and the next round looks again. Else the number is worked out again now and goes only while it is still
        // below the one recorded; that recorded number is the snapshot the save below must still find
        let snapshot:number|null=null
        if(ios){
          if((this.pushedAt.get(sid)??-Infinity)>=roundAt)return
          snapshot=(db.query('SELECT badge FROM push_phone_sync WHERE subscription_id=?').get(sid) as {badge:number|null}|null)?.badge??null
          const now=this.o.badge(sub.user_id)
          // the number goes only while it is still below the recorded one; ids alone go without it
          badge=now!==null&&snapshot!==null&&now<snapshot?now:null
          if(badge===null&&!newSet)return
        }
        const locale=getUser(db,sub.user_id)?.locale??teamDefaultLocale(db),abort=new AbortController(),wait=this.o.requestTimeoutMs??10_000,syncId=newId()
        const timer=setTimeout(()=>abort.abort(),wait)
        let status=0,syncStatus:{statusCode:number;error?:string}={statusCode:0}
        try{
          const beforeSend=()=>!abort.signal.aborted&&!this.stopped&&this.activeKeys().includes(key)&&this.session(sub.user_id,sub.session_id)&&this.enabled(sub.user_id)
          syncStatus=await bounded(syncTransport({device,payload:{notificationId:syncId,code:PUSH_SYNC_CODE,locale,tag:sub.id},sync:{notificationId:syncId,locale,tag:sub.id,clear,...(badge!==null?{badge}:{})},config:native,signal:abort.signal,beforeSend,ttlSeconds:ios?0:SYNC_TTL_S}),abort.signal,wait)
          status=syncStatus.statusCode
        }catch{status=0}finally{clearTimeout(timer);abort.abort()}
        if(status===410){db.query('DELETE FROM push_subscriptions WHERE id=?').run(sid);return}
        // an older gateway took no iPhone ids and there was no number to send instead: nothing went. The set is
        // remembered (no try every round) without counting in the day's syncs or starting the gap
        if(syncStatus.error===SYNC_NOTHING_SENT){remember({digest});return}
        const sent=status>=200&&status<300
        // a failed one is tried again after SYNC_GAP_MS (its number and set stay the old ones; its mark is cleared so
        // the next round looks again)
        if(sent){
          remember({digest,count:true})
          // the number only if no newer real push recorded its own meanwhile (it wins: the phone shows the newest)
          if(ios&&badge!==null)db.query('UPDATE push_phone_sync SET badge=? WHERE subscription_id=? AND badge IS ?').run(badge,sid,snapshot)
        }
        else db.query(`INSERT INTO push_phone_sync(subscription_id,synced_at,day,day_count) VALUES(?,?,?,1) ON CONFLICT(subscription_id) DO UPDATE SET read_mark=NULL,synced_at=excluded.synced_at,
          day=excluded.day,day_count=CASE WHEN push_phone_sync.day=excluded.day THEN push_phone_sync.day_count+1 ELSE 1 END`).run(sid,this.iso(),day)
        // counts only, never ids or what was read
        this.ctx.log.info('phone read sync',{device:sid.slice(-6),platform:device.platform,listed:clear.length,...(badge!==null?{badge}:{}),status})
      }})
    }
    // SYNC_PARALLEL at a time, no new one after SYNC_BUDGET_MS
    let next=0
    await Promise.all(Array.from({length:Math.min(SYNC_PARALLEL,jobs.length)},async()=>{while(next<jobs.length){const j=jobs[next++]!;await j.run()}}))
  }
  private async dispatch(){
    const keys=this.activeKeys();if(!keys.length)return
    this.enqueue(keys);const started=performance.now()
    // One in-flight transport, at most ten per tick and 30 s total; interval calls never overlap.
    for(let i=0;i<10&&!this.stopped&&performance.now()-started<29_000;i++){
      // the delivery due first, of either source, with the config key of its device row
      let src:Source|null=null,row:(Delivery&{next_at:string;kind:'web'|'native';user_id:string})|null=null
      for(const s of SOURCES){
        const r=this.ctx.db.query(`SELECT d.notification_id,d.subscription_id,d.attempts,d.expires_at,d.next_at,s.config_key,s.kind,s.user_id FROM ${s.deliveries} d JOIN push_subscriptions s ON s.id=d.subscription_id WHERE d.state='pending' AND d.next_at<=? ORDER BY d.next_at,d.notification_id,d.subscription_id LIMIT 1`).get(this.iso()) as (Delivery&{next_at:string;kind:'web'|'native';user_id:string})|null
        if(r&&(!row||r.next_at<row.next_at)){src=s;row=r}
      }
      if(!row||!src)return
      const key=row.config_key,allowed=this.eligible(src,row.subscription_id,row.notification_id,key)
      if(!allowed){this.ctx.db.query(`UPDATE ${src.deliveries} SET state='cancelled' WHERE notification_id=? AND subscription_id=? AND state='pending'`).run(row.notification_id,row.subscription_id);continue}
      // the phone app, on its first try: the person at Trina now (away.ts) saw it on the computer, so no phone push; right
      // after a start it waits once for the windows to reconnect. Never the owner's locked password check.
      if(row.kind==='native'&&row.attempts===0&&allowed.event!=='owner.reauth_locked'){
        const d=this.o.phoneDecision(row.user_id)
        // one line per phone push decided (owner 2026-11-19: "why did my phone ring at the Mac?" must be answerable from
        // the log): the notice kind, send / cancel / wait and what the server knew; never what the notice says
        this.ctx.log.info('phone push decision',{event:allowed.event,decision:d.kind,reason:d.reason??'n/a',user:row.user_id,device:row.subscription_id.slice(-6)})
        if(d.kind==='wait'){this.ctx.db.query(`UPDATE ${src.deliveries} SET next_at=? WHERE notification_id=? AND subscription_id=? AND state='pending'`).run(this.iso(d.until),row.notification_id,row.subscription_id);continue}
        if(d.kind==='cancel'){
          this.ctx.db.query(`UPDATE ${src.deliveries} SET state='cancelled',lease_until=NULL WHERE notification_id=? AND subscription_id=? AND state='pending'`).run(row.notification_id,row.subscription_id)
          continue
        }
      }
      const changed=this.ctx.db.query(`UPDATE ${src.deliveries} SET state='sending',attempts=attempts+1,lease_until=? WHERE notification_id=? AND subscription_id=? AND state='pending'`).run(this.iso(this.o.now()+35_000),row.notification_id,row.subscription_id)
      if(!changed.changes)continue
      const abort=new AbortController(),r=row,from=src;this.flight={abort,src,userId:allowed.sub.user_id,sessionId:allowed.sub.session_id,subscriptionId:row.subscription_id,notificationId:row.notification_id,configKey:key}
      let status=0,failure:ReturnType<typeof pushFailure>|null=null,timedOut=false,sentBadge:number|null=null
      try{
        this.safeSecrets()
        const aad=`${allowed.sub.user_id}|${allowed.sub.session_id}|${allowed.sub.id}`
        const timeout=Math.min(this.o.requestTimeoutMs??10_000,Math.max(1,30_000-(performance.now()-started)))
        const timer=setTimeout(()=>{timedOut=true;abort.abort()},timeout)
        const beforeSend=()=>!abort.signal.aborted&&!!this.eligible(from,r.subscription_id,r.notification_id,key),ttlSeconds=Math.max(0,Math.floor((Date.parse(r.expires_at)-this.o.now())/1000))
        try{
          if(allowed.sub.kind==='native'){
            const native=this.o.native();if(!native)throw new Error('push_native_off')
            const device=this.vault.decrypt(aad,'native-push',allowed.sub.secret_enc,allowed.sub.key_version) as NativeDevice
            // The gateway gets ids, the event code and the recipient's language; it picks generic words itself.
            const locale=getUser(this.ctx.db,allowed.sub.user_id)?.locale??teamDefaultLocale(this.ctx.db),path=pushPathOf(this.ctx,allowed.event,r.notification_id)
            // tag: this device's id on this team; the gateway hands it to the app as data.device, and the app ignores a tap for another device.
            // badge: the person's count now (what the page would show on the icon), a number only; an iPhone's only (the
            // gateway sends none to Android: launchers count the notifications there)
            const badge=device.platform==='ios'?this.o.badge(allowed.sub.user_id):null
            sentBadge=badge
            // label: an Android app that registered a label key builds a room push itself (data-only FCM) and names who
            // and where (docs/decisions/20261121-android-push-who-where.md); an older app gets the gateway's line
            // code: a person's message in a chat goes as a room code, so the phone asks for its words (push-native.ts nativeCode)
            const code=nativeCode(allowed.event),label=device.platform==='android'&&!!allowed.sub.label_hash&&labelCode(code)
            status=(await bounded(this.o.nativeTransport({device,payload:{notificationId:r.notification_id,code,locale,tag:r.subscription_id,...(path?{path}:{}),...(badge!==null?{badge}:{}),...(label?{label:true as const}:{})},config:native,signal:abort.signal,beforeSend,ttlSeconds}),abort.signal,timeout)).statusCode
          }else{
            const config=this.o.config();if(!config)throw new Error('push_web_off')
            const sub=this.vault.decrypt(aad,'web-push',allowed.sub.secret_enc,allowed.sub.key_version) as PushSubscription
            status=(await bounded(this.o.transport({subscription:sub,payload:{notificationId:r.notification_id,subscriptionId:r.subscription_id,code:allowed.event},config,signal:abort.signal,beforeSend,ttlSeconds}),abort.signal,timeout)).statusCode
          }
        }finally{clearTimeout(timer)}
      }catch(e){failure=pushFailure(e);if(timedOut&&failure.outcome==='push_cancelled')failure.outcome='push_timeout'}
      finally{abort.abort();this.flight=null}
      // One line per attempt with the outcome code only: the status, or our transport code with the phase, the system
      // error code and the address families tried. No provider body, endpoint, token, key, address or raw error.
      const outcome={kind:allowed.sub.kind,attempt:row.attempts+1,...(failure??{status})}
      if(failure?.outcome!=='push_cancelled'&&!(status>=200&&status<300))this.ctx.log.warn('push delivery failed',outcome)
      else this.ctx.log.debug(failure?'push delivery cancelled':'push delivered',outcome)
      // what this phone may now show (sent, or a send whose answer never came; also when it was read meanwhile): a read
      // of it later takes it off (syncPhones). The iPhone's icon shows this number, so a read that lowers it sends a sync
      if(allowed.sub.kind==='native'){
        const delivered=status>=200&&status<300
        if(delivered||(status===0&&failure?.outcome!=='push_cancelled'))this.ctx.db.query('INSERT INTO push_phone_ledger(subscription_id,notification_id,src,sent_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING').run(row.subscription_id,row.notification_id,src.inbox,this.iso())
        if(delivered)this.pushedAt.set(row.subscription_id,++this.pushSeq)
        if(delivered&&sentBadge!==null)this.ctx.db.query('INSERT INTO push_phone_sync(subscription_id,badge) VALUES(?,?) ON CONFLICT(subscription_id) DO UPDATE SET badge=excluded.badge').run(row.subscription_id,sentBadge)
      }
      if(this.stopped){this.ctx.db.query(`UPDATE ${src.deliveries} SET state='pending',next_at=?,lease_until=NULL WHERE notification_id=? AND subscription_id=? AND state='sending'`).run(this.iso(this.o.now()+30_000),row.notification_id,row.subscription_id);return}
      // Web Push: the provider says the subscription is gone (404/410; WNS too: 404 an unknown channel, 410 an expired
      // one). The gateway answers 410 only for a dead token (its 404 means a wrong address, which must not delete phones).
      if(status===410||(status===404&&allowed.sub.kind==='web')){this.ctx.db.query('DELETE FROM push_subscriptions WHERE id=?').run(row.subscription_id);continue}
      if(!this.eligible(src,row.subscription_id,row.notification_id,key)){
        this.ctx.db.query(`UPDATE ${src.deliveries} SET state='cancelled',lease_until=NULL WHERE notification_id=? AND subscription_id=? AND state='sending'`).run(row.notification_id,row.subscription_id);continue
      }
      // 406 is how WNS (Microsoft Edge) says "too many for now": tried again later like 429
      const attempts=row.attempts+1,success=status>=200&&status<300,retry=status===0||status===429||(status===406&&allowed.sub.kind==='web')||status>=500
      const state=success?'sent':retry&&attempts<MAX_ATTEMPTS?'pending':'failed'
      this.ctx.db.query(`UPDATE ${src.deliveries} SET state=?,next_at=?,lease_until=NULL WHERE notification_id=? AND subscription_id=? AND state='sending'`).run(state,this.iso(this.o.now()+(attempts===1?30_000:120_000)),row.notification_id,row.subscription_id)
    }
  }
  start(){if(this.timer||this.stopped)return;this.timer=setInterval(()=>void this.tick(),1000);this.timer.unref?.();void this.tick()}
  async stop(){this.stopped=true;if(this.timer)clearInterval(this.timer);this.timer=null;this.flight?.abort.abort();this.unlisten();await this.work;await this.syncWork}
}
export function pushOf(ctx:AppContext){let s=services.get(ctx);if(!s){s=new PushService(ctx);services.set(ctx,s)}return s}
export function installPush(ctx:AppContext){const s=pushOf(ctx);s.start();ctx.onClose(()=>s.stop())}
