export interface ClusterInfo {
  context: string
  server: string
  version: string
  nodes: number
  inCluster: boolean
  allowSecretReveal: boolean
  allowExec: boolean
  /** Restart, delete pod and scale are allowed for this user (ADMIN, and switched on on the server). */
  allowActions: boolean
  /** Selected when the URL names no namespace (only those that exist); empty = all. */
  defaultNamespaces: string[]
}

/** A main app's port-forward (list's Port column): Service port `port` on localhost:`localPort`. */
export interface PortForward {
  namespace: string
  app: string
  service: string
  port: number
  localPort: number
}

/** A Deployment or StatefulSet at 0 replicas: no pods, so listed separately to stay visible (and scalable). */
export interface ScaledDown {
  namespace: string
  kind: string
  name: string
  app: string
  version: string | null
}

/** A Deployment, StatefulSet, DaemonSet or ReplicaSet, as the actions see it. */
export interface WorkloadInfo {
  namespace: string
  kind: string
  name: string
  replicas: number | null
  ready: number
  updated: number
  available: number
  canScale: boolean
  canRestart: boolean
}

/** A namespace's Deployments / StatefulSets: running, and paused (scaled to 0 by Pause, counts remembered). */
export interface PauseState {
  namespace: string
  running: number
  paused: number
  /** Why it can't be paused (Kubernetes' own, or Red Skull's), or null. */
  protectedReason: string | null
}

export interface PauseResult {
  namespace: string
  /** "Deployment/web 2→0", ... */
  changed: string[]
}

export interface NamespaceInfo {
  name: string
  phase: string
  createdAt: string
  /** The namespace's `group` / `env` labels (infra-dev: infra / dev), when set. */
  group: string | null
  env: string | null
}

export interface ContainerSummary {
  name: string
  image: string
  ready: boolean
  restarts: number
  state: string
  reason: string | null
  init: boolean
  /** An init container with restartPolicy: Always (native sidecar): runs beside the app's containers. */
  sidecar: boolean
}

export interface PodSummary {
  namespace: string
  name: string
  /** Application name used for grouping (app labels, else the owning workload). */
  app: string
  /** Version it runs: `app.kubernetes.io/version` / `version` label, else the main container's image tag. */
  version: string | null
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

/** `fromApp` is configured (env vars / ConfigMaps) to reach `toApp`. `via` names where; never values. */
/** A resource in the graph view (/api/topology). id: "Kind/namespace/name". */
export interface TopologyNode {
  id: string
  kind: string
  namespace: string
  name: string
  /** The app it belongs to (one card per app). */
  app: string
  /** ok, warn, bad or idle; null for pods (taken from the pod list). */
  health: string | null
  status: string | null
  detail: string | null
  /** A Service outside the selected namespaces that an app here is configured to reach. */
  outside: boolean
}

/** owns, selects, routes, uses, mounts, connects. label: where it was found (never a value). */
export interface TopologyEdge {
  from: string
  to: string
  type: string
  label: string | null
}

export interface Topology {
  nodes: TopologyNode[]
  edges: TopologyEdge[]
}

export interface Connection {
  fromNamespace: string
  fromApp: string
  toNamespace: string
  toApp: string
  /** Services named, as "svc.namespace". */
  services: string[]
  /** Where the reference was found: "env DB_HOST", "configmap/app-config:servers.yml". */
  via: string[]
  /** Native sidecar containers of fromApp whose config holds the reference. */
  sidecars: string[]
  /** The app's own containers hold it too (false: only a sidecar does). */
  direct: boolean
}

export interface ContainerDetail {
  name: string
  image: string
  imageId: string | null
  init: boolean
  /** An init container with restartPolicy: Always (native sidecar): runs beside the app's containers. */
  sidecar: boolean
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
  passwordChangedAt: string | null
  /** How this session signed in: a Red Skull password, or "Sign in with Heimdall" (no password to change here). */
  provider: 'password' | 'heimdall'
  policy: {
    maxFailedAttempts: number
    lockMinutes: number
    minPasswordLength: number
    rateLimitAttempts: number
    rateLimitWindowSeconds: number
  }
}

export type LoginOutcome =
  | 'SUCCESS'
  | 'BAD_PASSWORD'
  | 'UNKNOWN_USER'
  | 'LOCKED_OUT'
  | 'LOCKED'
  | 'RATE_LIMITED'
  | 'PASSWORD_CHANGED'
  | 'PASSWORD_CHANGE_FAILED'

export interface LoginHistoryEntry {
  at: string
  outcome: LoginOutcome
  ip: string | null
  userAgent: string | null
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

/** A write request (JSON body) with the CSRF token; throws with the server's message on failure. */
async function send<T>(method: 'POST' | 'PUT' | 'DELETE', path: string, json?: unknown): Promise<T | null> {
  const csrf = await fetch('/api/auth/csrf', { credentials: 'same-origin' }).then((r) => r.json())
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { [csrf.headerName]: csrf.token, ...(json === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: json === undefined ? undefined : JSON.stringify(json),
  })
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
  return res.status === 204 ? null : ((await res.json()) as T)
}

/**
 * Fetches a fresh single-use nonce + the server's RSA public key from /api/auth/challenge and returns an
 * encrypter for `nonce + "\n" + password` (RSA-OAEP, SHA-256). Requests then carry only ciphertext, which only
 * the server can decrypt and which can't be replayed. Passwords never leave the browser in plain text.
 */
async function challenge(): Promise<(password: string) => Promise<string>> {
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
  return async (password: string) => {
    const cipher = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, new TextEncoder().encode(`${nonce}\n${password}`))
    // Base64 here only makes the *ciphertext* safe to put in a form field; it hides nothing by itself.
    let bin = ''
    for (const b of new Uint8Array(cipher)) bin += String.fromCharCode(b)
    return btoa(bin)
  }
}

/** Turns an auth error response into a readable message (rate limit, lockout, policy…). */
async function authError(res: Response, fallback: string): Promise<Error> {
  const body = await res.json().catch(() => null)
  if (res.status === 429) {
    const wait = res.headers.get('Retry-After')
    return new Error(body?.message ?? `Too many attempts. Try again in ${wait ?? 'a few'} seconds.`)
  }
  return new Error(body?.message ?? `${fallback} (${res.status})`)
}

export interface DevAccount {
  username: string
  roles: string[]
  password: string
}

/** Starts "Sign in with Heimdall" (a full-page redirect, handled by the server). */
export const HEIMDALL_SIGN_IN_URL = '/oauth2/authorization/heimdall'

export const auth = {
  /** What the login page offers besides passwords. */
  options: async (): Promise<{ heimdall: boolean }> => {
    const res = await fetch('/api/auth/options', { credentials: 'same-origin' }).catch(() => null)
    return res?.ok ? res.json() : { heimdall: false }
  },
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
    const encrypt = await challenge()
    const credential = await encrypt(password)
    const res = await post('/api/auth/login', new URLSearchParams({ username, credential }))
    if (!res.ok) throw await authError(res, 'Sign-in failed')
  },
  /** Both passwords are encrypted with the same single-use nonce; the request holds only ciphertext. */
  changePassword: async (current: string, next: string) => {
    const encrypt = await challenge()
    const body = new URLSearchParams({ current: await encrypt(current), next: await encrypt(next) })
    const res = await post('/api/auth/password', body)
    if (res.status === 401) {
      const err = await authError(res, 'Password change failed')
      window.dispatchEvent(new Event(AUTH_EXPIRED)) // locked out: the session is gone
      throw err
    }
    if (!res.ok) throw await authError(res, 'Password change failed')
  },
  history: (limit = 15) => get<LoginHistoryEntry[]>(`/api/auth/history?limit=${limit}`),
  logout: () => post('/api/auth/logout'),
}

const e = encodeURIComponent
const podPath = (ns: string, pod: string) => `/api/namespaces/${e(ns)}/pods/${e(pod)}`
const workloadPath = (ns: string, kind: string, name: string) => `/api/namespaces/${e(ns)}/workloads/${e(kind)}/${e(name)}`
const containerPath = (ns: string, pod: string, c: string) => `${podPath(ns, pod)}/containers/${e(c)}`

export const api = {
  cluster: () => get<ClusterInfo>('/api/cluster'),
  namespaces: () => get<NamespaceInfo[]>('/api/namespaces'),
  pods: (ns: string) => get<PodSummary[]>(ns ? `/api/pods?namespace=${e(ns)}` : '/api/pods'),
  connections: () => get<Connection[]>('/api/connections'),
  topology: (namespaces: string[]) => get<Topology>(`/api/topology?namespaces=${e(namespaces.join(','))}`),
  scaledDown: () => get<ScaledDown[]>('/api/scaled-down'),
  ports: () => get<PortForward[]>('/api/ports'),
  pauseStates: () => get<PauseState[]>('/api/pause-states'),
  /* Write actions: ADMIN-only, audited on the server. */
  deletePod: (ns: string, pod: string) => send<void>('DELETE', podPath(ns, pod)),
  pause: (ns: string) => send<PauseResult>('POST', `/api/namespaces/${e(ns)}/pause`),
  resume: (ns: string) => send<PauseResult>('POST', `/api/namespaces/${e(ns)}/resume`),
  restartPod: (ns: string, pod: string) => send<void>('POST', `${podPath(ns, pod)}/restart`),
  workload: (ns: string, kind: string, name: string) => get<WorkloadInfo>(workloadPath(ns, kind, name)),
  restart: (ns: string, kind: string, name: string) => send<WorkloadInfo>('POST', `${workloadPath(ns, kind, name)}/restart`),
  scale: (ns: string, kind: string, name: string, replicas: number) =>
    send<WorkloadInfo>('PUT', `${workloadPath(ns, kind, name)}/scale`, { replicas }),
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
