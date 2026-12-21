import type { AboutContent } from './About'

export const ABOUT: AboutContent = {
  app: 'Red Skull',
  tagline: 'a web console for Kubernetes',
  intro:
    'Red Skull shows every namespace, application and pod, with live logs, environment variables (Secrets masked) and a map of who talks to whom. Your app needs no code and no agent to appear here: Red Skull reads the cluster through the Kubernetes API, so a few standard labels are all it takes for your pods to be grouped and named well.',
  diagramTitle: 'How your app shows up in Red Skull',
  nodes: [
    { id: 'deploy', col: 0, row: 0, title: 'Your deploy', sub: 'kubectl apply / CI', tone: 'violet' },
    { id: 'app', col: 0, row: 1, title: 'Your app', sub: 'Deployment + pods', tone: 'ok' },
    { id: 'k8s', col: 1, row: 1, title: 'Kubernetes API', sub: 'pods, logs, events', tone: 'sky' },
    { id: 'rs', col: 2, row: 1, title: 'Red Skull', sub: 'read-only ClusterRole', tone: 'accent' },
    { id: 'you', col: 2, row: 2, title: 'You', sub: 'ADMIN or VIEWER', tone: 'muted' },
  ],
  steps: [
    { from: 'deploy', to: 'k8s', route: 'hv', label: 'applies labelled manifests', detail: 'app.kubernetes.io/name, version', at: { x: 420, y: 24, anchor: 'middle' } },
    { from: 'k8s', to: 'app', label: 'runs your pods', detail: 'in your namespace' },
    { from: 'rs', to: 'k8s', lane: -1, label: 'lists + watches pods', detail: 'get/list/watch only' },
    { from: 'k8s', to: 'rs', lane: 1, label: 'streams logs + changes', detail: 'pods/log, events' },
    { from: 'you', to: 'rs', lane: -1, label: 'signs in', detail: 'ADMIN acts, VIEWER reads' },
    { from: 'rs', to: 'you', lane: 1, label: 'live pods, logs, map', detail: 'Server-Sent Events' },
  ],
  stepsTitle: 'Make your app look right in four steps',
  cards: [
    {
      title: 'Label your workload',
      body: 'Pods are grouped by namespace, then by application. The name comes from the first label that is set: `app.kubernetes.io/name`, `app`, `k8s-app`, `app.kubernetes.io/instance`, `component`.',
      code: 'metadata:\n  labels:\n    app.kubernetes.io/name: orders\n    app.kubernetes.io/version: "2.4.0"\nspec:\n  template:\n    metadata:\n      labels:\n        app.kubernetes.io/name: orders\n        app.kubernetes.io/version: "2.4.0"',
      note: 'Without a version label Red Skull uses the image tag. A workload named `<app>-…-agent` is listed under `<app>`.',
    },
    {
      title: 'Label your namespace',
      body: 'Namespaces labelled `group` and `env` are listed under their group, in environment order (dev, qa, stage, prod).',
      code: 'kubectl label namespace orders-dev group=product env=dev',
    },
    {
      title: 'Expose a Service',
      body: 'The Map view draws a connection for each Service in front of your pods, so callers and callees line up.',
    },
    {
      title: 'Open it in Red Skull',
      body: 'Pick your namespace in the menu next to the logo. Click a pod for its overview, live logs, env vars and events.',
      code: 'make port-forward      # → http://localhost:8091',
    },
  ],
  codeTitle: 'Check it',
  stacks: [
    {
      name: 'What Red Skull may read',
      hint: 'One ClusterRole with read verbs only; actions (scale, restart) are separate and for ADMINs.',
      code: 'kubectl auth can-i list pods -A --as=system:serviceaccount:infra-dev:red-skull       # yes\nkubectl auth can-i get pods/log -A --as=system:serviceaccount:infra-dev:red-skull    # yes',
    },
    {
      name: 'Your labels',
      hint: 'See what Red Skull will group by:',
      code: 'kubectl -n orders-dev get pods -L app.kubernetes.io/name,app.kubernetes.io/version',
    },
  ],
  talks: [
    ['Your deploy → Kubernetes', 'manifests with labels', 'on every deploy', 'your own kubeconfig / CI credentials'],
    ['Red Skull → Kubernetes', '`get, list, watch` on namespaces, pods, pods/log, events, configmaps, nodes, services', 'while someone has a view open', 'its ServiceAccount, read-only ClusterRole'],
    ['Kubernetes → Red Skull', 'watch events and log lines', 'live', 'TLS to the API server; nothing is stored'],
    ['You → Red Skull', 'sign in, pick namespaces, open logs', 'any time', 'password encrypted in the browser, lockout, ADMIN / VIEWER roles'],
    ['Red Skull → you', 'pods, logs, env (Secrets masked), map', 'live', 'Server-Sent Events over your session'],
  ],
  foot: 'Red Skull never needs anything inside your container: it only reads what Kubernetes already knows. Details: `docs/pods.md` · `docs/deployment.md#rbac`.',
}
