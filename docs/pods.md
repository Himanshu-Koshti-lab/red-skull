# Pod list

The landing page: namespaces in the sidebar, the stat cards, and every pod grouped by namespace and application.
Clicking a pod opens its [details](pod-details.md).

![Landing page as admin](screenshots/02-dashboard.png)

## Sidebar and header

- **Namespaces:** *All namespaces*, then every namespace with its pod count and a dot showing its worst pod health:
  green healthy, amber pending, coral failing, grey completed, hollow empty. **Click a namespace to add it to
  the view, click it again to remove it**: the list, the stat cards and the graph cover all the selected
  namespaces (the URL keeps them as `?ns=a,b`). Removing the last one shows all namespaces again. *N selected ✕*
  in the section header, or *All namespaces*, clears the selection. A *Find namespace* box appears when there are
  more than 8.
- **Groups and environments:** namespaces labelled `group` and `env` (`infra-dev` has `group: infra`, `env: dev`)
  are listed under their group, in environment order (dev, qa, stage, prod); unlabelled ones under *other*. Click a
  group heading to show exactly its namespaces, or an environment chip (*dev*, *qa*, ...) above the list to show
  every namespace of that environment. Clicking it again shows all namespaces. Without any `group` label the list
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

- **Header:** `context / namespace`, the Kubernetes version and node count, the *Live* / *Paused* toggle, and *Refresh*.
- **Stat cards:** pods, containers, healthy, pending, failing and total restarts in the selected namespace. A card
  that isn't zero gets a coloured top edge (all except pods and containers).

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
- **Live refresh** every 5 s. Turn off *Live* to freeze the view.
- **Links:** the URL holds the namespace, filter, pod, tab and container, so any view can be shared.

## Graph view

![Graph view](screenshots/19-graph-view.png)

The **☰ List / ✦ Graph** switch in the header shows the same pods as a map of the cluster, drawn as space. Your
choice is kept in the URL (`?view=graph`).

- **A left-to-right flow.** An app sits left of the apps it is configured to reach, so every arrow reads
  *depends on →*: e.g. `falcon → ers → kafka` and `falcon → pgaas → postgres`. Columns follow the longest chain of
  links before an app, and apps in a column are ordered to sit level with their neighbours, so links stay short.
  Apps with no link are listed on the right under *Not connected*, grouped by namespace (click a namespace name for
  its details).
- **Click an app or any of its pods to see its flow.** Only that app is shown, with everything that depends on it
  (directly or through others) on the left and everything it depends on on the right. A banner says how many there
  are on each side; **Show all** (or clicking the background) brings the whole map back.
- **App = circle, pod = dot inside it.** The circle's border is the app's health, each pod dot is coloured by that
  pod's health (the list's health colours), and the name, version and namespace sit under the circle.
- **Arrows are configured connections:** app A → app B when A's env vars (literal values, ConfigMap refs,
  `envFrom` ConfigMaps) or mounted ConfigMaps name one of B's Services. Both full names (`postgres.pgaas.svc:5432`)
  and short names (`http://rpaas-pgaas-agent:8080`) count. A short name only counts when it reads like a host:
  after `://` or `@`, before `:port`, or as the whole value of a key like `DB_HOST` or `API_URL`. This is how the
  apps are *configured*, not live traffic. **Secrets are never read**, so a database URL that lives in a Secret
  draws no arrow.
- **Helpers are moons on their app's rim**, not apps of their own. A **native sidecar** (an init container with
  `restartPolicy: Always`, e.g. pgaas-agent inside Falcon's pod) is a solid moon. A **helper pod**, a workload named
  `<app>-…-agent` in the same namespace (e.g. `rpaas-pgaas-agent`), is a ring on a short tether. A moon's colour is
  its health, and a failing helper colours its app too. The app's details list its helpers.
- **Links a helper holds start at its moon** and are drawn thin, dashed and faint, so the app-to-app links stand
  out. Hovering an app lights up its own links and dims the rest.
- **Move around:** drag the background to pan, scroll to zoom (or use **+ / −**), **⤢** fits everything. Drag an
  app to move it; it stays where you drop it. **↺** resets the layout.
- **Details, bottom right:** click a namespace, app or pod. A namespace shows its apps and health counts and can
  filter the view to it; an app shows its pods and connections (with the env var or ConfigMap key each was found
  in, never the value); a pod shows status, restarts, node and IP, and **Open pod details** opens it. Hovering an
  app lights up its connections; double-clicking it opens its pod. A namespace can also be added to or removed
  from the selected namespaces from here. **Resize the panel** by dragging its left edge, top edge or top-left
  corner; the size is remembered, and double-clicking a handle resets it.
- **Filtered views:** the namespace filter and the filter box apply. Apps outside the filter that a visible app
  connects to are drawn faded, so you can still see where the arrows lead.

![App details](screenshots/20-graph-details.png)

![Falcon's flow: what it depends on, left to right](screenshots/38-graph-focus.png)

![pgaas's flow: the 8 apps that depend on it on the left, postgres on the right](screenshots/39-graph-flow-pgaas.png)

Connections are refreshed every 30 s while *Live* is on, and only while the graph is showing.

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
