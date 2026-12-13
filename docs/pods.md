# Pod list

The landing page: namespaces in the sidebar, the cluster header, and every pod grouped by namespace and application.
Each fact has one place on screen, as in PGaas.
Clicking a pod opens its [details](pod-details.md).

![Landing page: cluster header, pod list and status bar](screenshots/02-dashboard.png)

## Sidebar and header

A URL that names no namespace opens on the **default namespaces**, *infra-dev* and *product-dev* (setting
`redskull.default-namespaces`, see [Configuration](configuration.md)). *All namespaces* still shows everything.

- **Namespaces:** *All namespaces*, then every namespace with its pod count and a dot showing its worst pod health:
  green healthy, amber pending, coral failing, grey completed, hollow empty. **Click a namespace to add it to
  the view, click it again to remove it**: the list, the cluster header and the graph cover all the selected
  namespaces (the URL keeps them as `?ns=a,b`). Removing the last one shows all namespaces again; *All namespaces*
  clears the selection. A *Find namespace* box appears when there are
  more than 8.
- **Groups and environments:** namespaces labelled `group` and `env` (`infra-dev` has `group: infra`, `env: dev`)
  are listed under their group, in environment order (dev, qa, stage, prod); unlabelled ones under *other*. Group headings are plain labels
  (their namespaces show the health and counts); click one to show exactly its namespaces. With more than one
  environment, a chip per environment (*dev*, *qa*, ...) above the list shows every namespace of it; with one, there
  is no chip, since it would just mean *all*. Clicking it again shows all namespaces. Without any `group` label the list
  stays flat.

![Sidebar grouped by the group and env labels](screenshots/35-namespace-groups.png)

- **Collapse:** **«** next to the brand, or **Ctrl+B** (⌘B), folds the sidebar into a 60 px rail; **»** or Ctrl+B
  expands it again. The rail has the same picks as the full list. *◎* is all namespaces. Each group gets its first
  three letters (*INF*, *PRO*, *OTH*) with its health dot; without groups, each namespace gets its first two letters.
  The environments (*dev*, *qa*, ...) follow. Names, namespaces and pod counts are in the tooltips. At the bottom are
  the failed sign-in warning (⚠, when there is one), the avatar (opens *Settings*), a one-button theme switch and
  sign out. The choice is kept in this browser (`red-skull.sidebar-collapsed`).

![Sidebar collapsed to a rail](screenshots/36-sidebar-collapsed.png)

![Collapsed rail with the infra group picked, dark theme](screenshots/37-sidebar-collapsed-dark.png)

- **Toolbar** (one row, wraps on narrow screens), left to right: the selected namespace (or *All namespaces*, or
  *N namespaces*, named in its tooltip), the **filter box** (shared by the list and the graph), the **cluster strip**,
  *Pause* / *Resume* for ADMINs, and the **List / Graph / Ports** switch.
- **Cluster strip:** an icon per item: the Kubernetes version and nodes (hover for in-cluster or the context and
  the API server), then for the selected namespaces **pods** (with a health bar, and how many are pending or
  failing when any are), **apps** (and how many are scaled to 0), **containers** (how many are not ready, if any)
  and **restarts** (hover for the pod with the most).
- **Status bar** (bottom): *live · every 5 s* (click to pause), when the list was last updated, *refresh*, and
  whether you can act (*actions on*) or not (*read-only*).
- **No repeats in the list:** with one namespace in view it gets no group row (the top bar names it); an app with
  one pod shows no totals (its pod row has them).

## Namespace › application grouping

![Applications collapsed](screenshots/10-collapsed-apps.png)

Pods are grouped by **namespace**, then by **application**. The application name comes from the first of these
labels that is set: `app.kubernetes.io/name`, `app`, `k8s-app`, `app.kubernetes.io/instance`, `component`. If none
is set, Red Skull uses the owning workload's name.

The tag next to an app shows how it runs:

| Tag | Meaning |
|---|---|
| `DEPLOYMENT` | Pods from a ReplicaSet that a Deployment created (the pod-template hash is stripped) |
| `DAEMONSET`, `STATEFULSET`, `JOB`, `CRONJOB` | The owning controller |
| `STATIC POD` | Pods owned by a Node (the control-plane components in kind) |
| `DEPLOYMENT/COREDNS` | The app label (`kube-dns`) differs from the workload name (`coredns`) |

- **Namespace rows** show app and pod counts, healthy/pending/failing dots and restarts.
- **App rows** show pods, ready containers and restarts.
- Click a row to collapse or expand it. *Expand* / *Apps* / *Namespaces* expands everything, or collapses all apps
  or all namespaces. Your browser remembers what is collapsed.

## Versions

Each app row shows the **version** it runs, as a chip next to its name. The version comes from the pod's
`app.kubernetes.io/version` label (or a plain `version` label). Without one, Red Skull uses the image tag of the app's
main container: the container named after the app, else the first one. So `pgaas:0.14.1` gives `0.14.1`, an untagged
image gives `latest`, and a digest-only image gives `@` plus 12 hex digits. While pods of one app run different
versions (a rollout under way), the row shows every version in amber with its pod count, e.g. `0.14.0 ×1`
`0.14.1 ×2`. The graph shows the version under each app's name, and its details panel shows it for apps and pods.
The filter box matches versions too.

## Finding pods

- **Filter box:** matches the pod, namespace, status, node, image or version.
- **Sortable columns:** pod, status, restarts, node, age. Sorting applies within each app.
- **Status as in `kubectl get pods`:** `Running`, `CrashLoopBackOff`, `ImagePullBackOff`, `Init:…`, `Terminating`, `Evicted`, and so on.
- **Live refresh** every 5 s. Click *live* in the status bar to freeze the view.
- **Links:** the URL holds the namespace, filter, pod, tab and container, so any view can be shared.

## Graph view

![Graph view](screenshots/19-graph-view.png)

The **☰ List / ✦ Graph** switch in the header shows the selected namespaces as a map of their Kubernetes resources
and how they hang together. Your choice is kept in the URL (`?view=graph`). Pick one namespace in the sidebar for
the clearest map; *All namespaces* shows them all, packed side by side.

- **Namespace = big box, app = circle inside it.** Each circle shows the app's kind (Deployment, StatefulSet,
  DaemonSet, or Service for one with no workload), its **name**, its **version** and its **health** (*Healthy*,
  *Degraded*, *Failing*, *Scaled to 0*, *No pods*) with how many pods are ready. The circle is the health colour,
  and the outer ring has one segment per pod in that pod's colour. Hover for the full name and version.
- **Click a circle to open it** into its card of resources (below); it opens in place and its details panel opens.
  Click the card's title bar (or its **−**) to close it back into a circle. **⊞ / ⊟** open or close every app.
  A resource picked in a details panel opens its app.
- **Apps are in layers:** inside a namespace, an app sits above the apps it is configured to reach (e.g. red-skull
  → pgaas → postgres top to bottom); apps with no link there come after. Namespaces follow the same order, callers
  first. Links between apps are square lines: down, across, down; a longer one runs in the gap beside the target's
  column.
- **An open app is a card**, its resources laid out as a tree, top to bottom: Ingress and Deployment; Service,
  ReplicaSet, StatefulSet and DaemonSet; pods; ConfigMaps, Secrets and PVCs. Each owner sits straight above its
  pods (Deployment → ReplicaSet → Pod is one column), each pod straight above the ConfigMaps, Secrets and PVCs only
  it uses, and each link runs straight down, with square bends when the two are not in line. Companion workloads such as `<app>-pgaas-agent` share their app's card. The card's dot and border are
  the app's health.
- **Resources are icons by kind** (see the legend: `ing`, `deploy`, `svc`, `rs`, `pod`, `cm`, `secret`, `pvc`) with
  the name and status under them. A pod's colour is its health; other resources carry a health dot: a workload or
  ReplicaSet by ready replicas, a Service by the readiness of the pods it selects, a PVC by its phase.
- **Lines inside a card** are how Kubernetes links them: Deployment → ReplicaSet → Pod and StatefulSet / DaemonSet
  → Pod by owner (blue), Service → Pod by selector (cyan, dashed), Ingress → Service by its rules (violet), Pod →
  ConfigMap / Secret / PVC by volumes, `env` and `envFrom` (grey, dotted). Kubernetes' own `kube-root-ca.crt` is
  left out.
- **Pink dashed lines between apps are configured connections** (from circle to circle, or from the resource
  when an app is open): an app's workload → a Service its env vars
  (literal values, ConfigMap refs, `envFrom` ConfigMaps) or mounted ConfigMaps name. Both full names
  (`postgres.pgaas.svc:5432`) and short names (`http://rpaas-pgaas-agent:8080`) count; a short name only when it
  reads like a host (after `://` or `@`, before `:port`, or the whole value of a key like `DB_HOST` or `API_URL`).
  This is how apps are *configured*, not live traffic. A Service in a namespace outside the selection is drawn
  faded in its own namespace box, so you can see where the line leads.
- **Secrets are never read or listed:** the graph knows a Secret only by the name a pod spec gives it.
- **Click a resource** (or hover a circle) to light up its links and, for a workload, ReplicaSet or pod, its whole ownership chain;
  everything else dims. Hovering does the same while the pointer is on it. Double-clicking a pod opens it.
- **Details, bottom right:** a pod or an app's workload opens the app panel (pods, helpers, connections, and for
  ADMINs **Restart** / **Scale**); any other resource shows its namespace, app, status and its links in and out
  (with the env var or volume each was found in, never a value), each clickable. Click a namespace name for its
  apps and to filter the view to it. **Resize the panel** by dragging its left edge, top edge or top-left corner.
- **Move around:** drag to pan, scroll to zoom (or **+ / −**), **⤢** fits everything.
- **Filter box:** keeps the apps with a resource whose name, kind, app, namespace or status matches.

![Falcon opened from its circle: its resources as a tree, its links to ers and pgaas lit, the app panel](screenshots/38-graph-focus.png)

![A Secret clicked: the pod that uses it and how](screenshots/39-graph-secret.png)

![Every app in infra-dev opened (⊞): each pod above the config only it uses](screenshots/40-graph-open-all.png)

The graph is refreshed every 15 s while *live* is on, and only while it is showing.

## Ports view

![Ports view](screenshots/41-ports-view.png)

**⇄ Ports** lists every Service of the selected namespaces by app: each port and the container port it targets,
the pods the Service selects (ready / all), the **local port** and the `kubectl port-forward` command (*Copy*).
Red Skull runs in the cluster, so it can't open a forward on your machine itself: run the command in a terminal.

- **Local port:** the Service's `redskull.dev/local-port` annotation, else the `redskull.local-ports` setting (the
  dev overlay lists each repo's `make port-forward` port), else a suggestion marked `?`: the port itself, or
  8000 + port below 1024. The annotation and the setting name a Service's first port.
- **Forward:** your browser checks localhost on that port every 5 seconds while the console is live. *up* means
  something answers there, with *Open ↗* to open it. Non-HTTP ports (Postgres, Kafka) show *no answer* even when
  they are forwarded.
- The filter box matches the app, service, namespace or a port.

## Actions (ADMIN)

The pod details header has **↻ Restart pod**, **⟳ Restart all (N)** and **⇅ Scale** (or **🗑 Delete pod** for a pod
nothing would recreate). The graph's details panel has Restart all and Scale for an app (when all its pods belong to
one workload), and Restart pod / Delete pod for a pod.

![Pod actions in the details header](screenshots/21-pod-actions.png)

![Scale dialog](screenshots/22-scale.png)

- **Restart pod**: only this pod. It is deleted and its controller creates a fresh one; the workload's other pods
  keep running. Refused for a pod without a controller (it would not come back) and for a static pod.
- **Restart all (N)**: a rollout restart of the pod's Deployment, StatefulSet or DaemonSet, like
  `kubectl rollout restart`: **every** pod is replaced, gradually, following the update strategy.
- **Scale**: set the replicas of a Deployment, StatefulSet or ReplicaSet (0–50) with − / + or a number. Scaling a
  running workload to 0 needs its name typed in.
- **Delete pod**: only for pods nothing recreates (a bare pod, or a static pod). A pod **without a controller** does
  not come back, so its name must be typed in first. For any other pod, use Restart pod.

![Restart only this pod](screenshots/26-restart-pod.png)

![Restart all pods](screenshots/25-restart-all.png)

![Scaling to 0 needs the name typed in](screenshots/24-scale-to-zero-confirmed.png)

![Deleting a pod without a controller](screenshots/27-delete-standalone.png)

![Restart and Scale in the graph](screenshots/28-graph-app-actions.png)

**Scaled to 0.** A Deployment or StatefulSet at 0 replicas has no pods, but it stays in the list (tagged
*scaled to 0*) and in the graph (an empty dashed circle with a 0), with **Scale** for ADMINs to bring it back.

![Scaled to 0 in the list](screenshots/32-scaled-to-zero-list.png)

![Scaled to 0 in the graph](screenshots/33-scaled-to-zero-graph.png)

**Pause and resume a namespace.** With exactly one namespace selected, the top bar has **⏸ Pause <namespace>**: it
scales every running Deployment and StatefulSet of that namespace to 0, for example a qa environment nobody is using,
to free its memory. You type the namespace name to confirm. Each workload remembers its replica count in the
annotation `redskull.dev/paused-replicas`; **▶ Resume <namespace>** brings them all back. A workload scaled up while
paused (a redeploy, or Scale) keeps that count. Volumes, Secrets, Services and DaemonSets are not touched. The sidebar
tags a paused namespace *paused*. Kubernetes' own namespaces (`kube-system`, ...) and the namespace Red Skull runs in
can't be paused.

Each one asks for confirmation, is checked again on the server, and is recorded with your user name, success or
failure, in table `rs_action_event` and in the server log. Viewers see no buttons. Turn actions off for everyone with
`REDSKULL_ALLOW_ACTIONS=false` (see [configuration.md](configuration.md)).

## As a viewer

![Viewer landing page](screenshots/12-viewer-landing.png)

The same console, without the action buttons. The sidebar shows `VIEWER` and *Read-only · secrets masked*.

*See also:* [pod-details.md](pod-details.md) · [api.md](api.md#cluster-and-pods)
