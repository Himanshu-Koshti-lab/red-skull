export interface ClusterInfo {
  context: string
  server: string
  version: string
  nodes: number
  inCluster: boolean
  allowSecretReveal: boolean
  allowExec: boolean
}

export interface NamespaceInfo {
  name: string
  phase: string
  createdAt: string
}

export interface ContainerSummary {
  name: string
  image: string
  ready: boolean
  restarts: number
  state: string
  reason: string | null
  init: boolean
}

export interface PodSummary {
  namespace: string
  name: string
  /** Application name used for grouping (app labels, else the owning workload). */
  app: string
  workloadKind: string
  workloadName: string
  phase: string
  status: string
  readyContainers: number
  totalContainers: number
  restarts: number
  node: string | null
  podIp: string | null
  createdAt: string
  containers: ContainerSummary[]
}

export interface ContainerDetail {
  name: string
  image: string
  imageId: string | null
  init: boolean
  ready: boolean
  restarts: number
  state: string
  reason: string | null
  message: string | null
  startedAt: string | null
  lastState: string | null
  lastReason: string | null
  lastExitCode: number | null
  lastFinishedAt: string | null
  ports: { name: string | null; containerPort: number; protocol: string }[]
  requests: Record<string, string>
  limits: Record<string, string>
  command: string[]
  args: string[]
}

export interface PodDetail {
  summary: PodSummary
  serviceAccount: string
  qosClass: string
  hostIp: string | null
  restartPolicy: string
  labels: Record<string, string>
  annotations: Record<string, string>
  owners: string[]
  conditions: { type: string; status: string; reason: string | null; message: string | null; lastTransition: string | null }[]
  containers: ContainerDetail[]
}

export interface EventInfo {
  type: string
  reason: string
  message: string
  count: number
  firstSeen: string | null
  lastSeen: string | null
  source: string | null
}

export interface EnvVar {
  name: string
  value: string | null
  source: 'literal' | 'configMap' | 'secret' | 'field' | 'resource' | 'runtime' | 'unknown'
  ref: string | null
  masked: boolean
}

export interface EnvResponse {
  container: string
  mode: 'spec' | 'runtime'
  vars: EnvVar[]
  warnings: string[]
}

export interface Me {
  username: string
  roles: string[]
  admin: boolean
  loginAt: string
  ip: string | null
  userAgent: string | null
  previousLoginAt: string | null
  previousLoginIp: string | null
  failedAttemptsSincePrevious: number
  lastFailedAt: string | null
  sessionTimeoutSeconds: number
  sessionLastAccessed: string
}

/** Fired on any 401 so the app can drop back to the login screen. */
export const AUTH_EXPIRED = 'redskull:auth-expired'

export class AuthError extends Error {}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: 'same-origin' })
  if (res.status === 401) {
    window.dispatchEvent(new Event(AUTH_EXPIRED))
    throw new AuthError('Not signed in')
  }
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`
    try {
      const body = await res.json()
      if (body?.message) msg = body.message
    } catch {
      /* not JSON */
    }
    throw new Error(msg)
  }
  const type = res.headers.get('content-type') ?? ''
  return (type.includes('json') ? res.json() : res.text()) as Promise<T>
}

/** POST with the CSRF token Spring Security expects (fetched fresh, since it changes at login). */
async function post(path: string, body?: URLSearchParams): Promise<Response> {
  const csrf = await fetch('/api/auth/csrf', { credentials: 'same-origin' }).then((r) => r.json())
  return fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { [csrf.headerName]: csrf.token },
    body,
  })
}

/**
 * Encrypts `nonce + "\n" + password` with the server's RSA public key (RSA-OAEP, SHA-256), using a
 * fresh single-use nonce from /api/auth/challenge. The request then carries only ciphertext, which
 * only the server can decrypt and which can't be replayed.
 */
async function encryptPassword(password: string): Promise<string> {
  if (!window.crypto?.subtle) {
    throw new Error('Secure sign-in needs HTTPS (or localhost): the browser disables Web Crypto on plain HTTP.')
  }
  const res = await fetch('/api/auth/challenge', { credentials: 'same-origin' })
  if (!res.ok) throw new Error(`Cannot start sign-in (${res.status})`)
  const { publicKey, nonce } = (await res.json()) as { publicKey: string; nonce: string }
  const key = await crypto.subtle.importKey(
    'spki',
    Uint8Array.from(atob(publicKey), (c) => c.charCodeAt(0)),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt'],
  )
  const cipher = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, new TextEncoder().encode(`${nonce}\n${password}`))
  // Base64 here only makes the *ciphertext* safe to put in a form field; it hides nothing by itself.
  let bin = ''
  for (const b of new Uint8Array(cipher)) bin += String.fromCharCode(b)
  return btoa(bin)
}

export interface DevAccount {
  username: string
  roles: string[]
  password: string
}

export const auth = {
  /** Quick-login accounts, only offered when the server runs with the `dev` profile (404 otherwise). */
  devAccounts: async (): Promise<DevAccount[]> => {
    const res = await fetch('/api/auth/dev-accounts', { credentials: 'same-origin' }).catch(() => null)
    return res?.ok ? res.json() : []
  },
  /** Returns null when not signed in (no event fired: this is the normal startup check). */
  me: async (): Promise<Me | null> => {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin' })
    if (res.status === 401) return null
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
    return res.json()
  },
  login: async (username: string, password: string) => {
    const credential = await encryptPassword(password)
    const res = await post('/api/auth/login', new URLSearchParams({ username, credential }))
    if (res.status === 401) {
      const body = await res.json().catch(() => null)
      throw new Error(body?.error === 'bad_credentials' || !body?.message ? 'Invalid username or password' : body.message)
    }
    if (!res.ok) throw new Error(`Sign-in failed (${res.status})`)
  },
  logout: () => post('/api/auth/logout'),
}

const e = encodeURIComponent
const podPath = (ns: string, pod: string) => `/api/namespaces/${e(ns)}/pods/${e(pod)}`
const containerPath = (ns: string, pod: string, c: string) => `${podPath(ns, pod)}/containers/${e(c)}`

export const api = {
  cluster: () => get<ClusterInfo>('/api/cluster'),
  namespaces: () => get<NamespaceInfo[]>('/api/namespaces'),
  pods: (ns: string) => get<PodSummary[]>(ns ? `/api/pods?namespace=${e(ns)}` : '/api/pods'),
  pod: (ns: string, pod: string) => get<PodDetail>(podPath(ns, pod)),
  events: (ns: string, pod: string) => get<EventInfo[]>(`${podPath(ns, pod)}/events`),
  env: (ns: string, pod: string, c: string, mode: 'spec' | 'runtime', reveal: boolean) =>
    get<EnvResponse>(`${containerPath(ns, pod, c)}/env?mode=${mode}&reveal=${reveal}`),
  logs: (ns: string, pod: string, c: string, tail: number, previous: boolean, timestamps: boolean) =>
    get<string>(`${containerPath(ns, pod, c)}/logs?tail=${tail}&previous=${previous}&timestamps=${timestamps}`),
  logStreamUrl: (ns: string, pod: string, c: string, tail: number, timestamps: boolean) =>
    `${containerPath(ns, pod, c)}/logs/stream?tail=${tail}&timestamps=${timestamps}`,
}

export function age(iso: string | null | undefined): string {
  if (!iso) return '—'
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}h${m % 60 ? `${m % 60}m` : ''}`
  return `${Math.floor(h / 24)}d`
}

export type Health = 'ok' | 'warn' | 'bad' | 'idle'

export function podHealth(p: PodSummary): Health {
  const s = p.status
  if (s === 'Succeeded' || s === 'Completed') return 'idle'
  if (/BackOff|Err|Fail|Evicted|OOM|Invalid|Unknown/i.test(s)) return 'bad'
  if (s !== 'Running' || p.readyContainers < p.totalContainers) return 'warn'
  return 'ok'
}
