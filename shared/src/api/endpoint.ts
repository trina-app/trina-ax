// Endpoint definitions: one object per REST endpoint, used by the server (validation, auth level, routing) and
// by clients (typed calls). The path uses Hono/Express style params (":id").
import { z } from 'zod'

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/**
 * Who may call it.
 * - public: no session (health, login, invite info)
 * - user: any signed-in active user (must_change_password users only reach endpoints marked allowWhilePasswordChange)
 * - admin: role admin or owner
 * - owner: role owner
 * - owner-reauth: owner, and the body carries `password` (re-entered) — update / restore (tab 4)
 * - admin-reauth: owner or admin, and the body carries `password` (re-entered) — the team API engine (it sets where the team's conversations go)
 */
export type AuthLevel = 'public' | 'user' | 'admin' | 'owner' | 'owner-reauth' | 'admin-reauth'

/** Raw body (PUT chunk). The server reads at most maxBytes, streaming. */
export interface BinaryBody { kind: 'binary'; maxBytes: number }
/** multipart/form-data with exactly one file part named "file" plus text fields validated by `fields`. */
export interface MultipartBody<F extends z.ZodType = z.ZodType> { kind: 'multipart'; fields: F; maxBytes: number }
export type BodySpec = z.ZodType | BinaryBody | MultipartBody
/** Streamed bytes (downloads; Range supported when `range` is true). */
export interface StreamResponse { kind: 'stream'; range: boolean }
/** 204 No Content */
export interface EmptyResponse { kind: 'empty' }
export type ResponseSpec = z.ZodType | StreamResponse | EmptyResponse

/** Component that implements the endpoint (docs/WORKPLAN.md). */
export type Owner = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G'

export interface Endpoint<
  M extends Method = Method,
  P extends string = string,
  Q extends z.ZodType | undefined = z.ZodType | undefined,
  B extends BodySpec | undefined = BodySpec | undefined,
  R extends ResponseSpec = ResponseSpec,
  A extends AuthLevel = AuthLevel,
> {
  method: M
  path: P
  auth: A
  owner: Owner
  /** success status (default 200; 201 create, 202 accepted job/turn, 204 empty) */
  status?: number
  query?: Q
  body?: B
  response: R
  /** reachable while users.must_change_password is set */
  allowWhilePasswordChange?: boolean
  /** The admin step-up (server/src/auth/mfa.ts, docs/decisions/20261207-step-up-google-data-only.md): 'google-data' on an
   * admin or owner endpoint that connects, reconnects, changes the access of, reads the data of or removes one of the
   * team's Google data connections (a Drive shared with the team, the team's shared Gmail, Calendar, Docs or Sheets), or
   * changes the Google app they run on. Such an endpoint answers an owner's or admin's sign-in only after a step-up (403
   * params.reason step_up_required). 'method': the person's own step-up methods changed or weakened with one already
   * (new recovery codes, removing the authenticator or the text-message number), which asks the same. Every other
   * endpoint never asks. */
  stepUp?: 'google-data' | 'method'
  summary: string
}

export function endpoint<
  M extends Method, P extends string, Q extends z.ZodType | undefined = undefined, B extends BodySpec | undefined = undefined, R extends ResponseSpec = ResponseSpec, A extends AuthLevel = AuthLevel,
>(e: Endpoint<M, P, Q, B, R, A>): Endpoint<M, P, Q, B, R, A> {
  return e
}

export const binary = (maxBytes: number): BinaryBody => ({ kind: 'binary', maxBytes })
export const multipart = <F extends z.ZodType>(fields: F, maxBytes: number): MultipartBody<F> => ({ kind: 'multipart', fields, maxBytes })
export const stream = (range = true): StreamResponse => ({ kind: 'stream', range })
export const empty: EmptyResponse = { kind: 'empty' }

export const isSchema = (x: unknown): x is z.ZodType => !!x && typeof x === 'object' && 'safeParse' in (x as object)

// ---------------- type helpers ----------------
type ParamNames<P extends string> = P extends `${string}:${infer Name}/${infer Rest}` ? Name | ParamNames<`/${Rest}`> : P extends `${string}:${infer Name}` ? Name : never
/** { id: string } for "/api/chats/:id" */
export type PathParams<P extends string> = { [K in ParamNames<P>]: string }

export type QueryOf<E> = E extends Endpoint<any, any, infer Q, any, any> ? (Q extends z.ZodType ? z.input<Q> : undefined) : never
export type BodyOf<E> = E extends Endpoint<any, any, any, infer B, any>
  ? B extends z.ZodType ? z.input<B>
  : B extends MultipartBody<infer F> ? { fields: z.input<F>; file: Blob; filename?: string }
  : B extends BinaryBody ? Blob | ArrayBuffer | Uint8Array
  : undefined
  : never
/** parsed body as the server handler sees it */
export type ParsedBodyOf<E> = E extends Endpoint<any, any, any, infer B, any> ? (B extends z.ZodType ? z.output<B> : undefined) : never
export type ParsedQueryOf<E> = E extends Endpoint<any, any, infer Q, any, any> ? (Q extends z.ZodType ? z.output<Q> : undefined) : never
export type ResponseOf<E> = E extends Endpoint<any, any, any, any, infer R> ? (R extends z.ZodType ? z.output<R> : R extends StreamResponse ? Response : void) : never
export type ParamsOf<E> = E extends Endpoint<any, infer P, any, any, any> ? PathParams<P> : never

/** Fill ":name" params; values are URI-encoded. */
export function buildPath(path: string, params: Record<string, string> = {}): string {
  return path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_, k: string) => {
    const v = params[k]
    if (v === undefined) throw new Error(`missing path param ${k} for ${path}`)
    return encodeURIComponent(v)
  })
}
