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
  the view, click it again to remove it**: the list, the cluster header and the map cover all the selected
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
  The environments (*dev*, *qa*, ...) follow. Names, namespaces and pod counts are in the tooltips. Your session,
  the theme and sign out are in the profile menu at the top right, not in the sidebar. The choice is kept in this browser (`red-skull.sidebar-collapsed`).

![Sidebar collapsed to a rail](screenshots/36-sidebar-collapsed.png)

![Collapsed rail with the infra group picked, dark theme](screenshots/37-sidebar-collapsed-dark.png)

- **Toolbar** (one row, wraps on narrow screens), left to right: the selected namespace (or *All namespaces*, or
  *N namespaces*, named in its tooltip), the **filter box** (shared by the list and the map), the **cluster strip**,
  *Pause* / *Resume* for ADMINs, and the **List / Map** switch.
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

## Port column

![Port column](screenshots/41-list-port-column.png)

The list's **Port** column (after IP) shows the local port of the main apps only (Hawkeye, PGaas, Red Skull, ...;
no agents or databases). Green `:8195` means it is forwarding on this machine: click to open it. Hollow
`:8102 copy` means it is not: click to copy the `kubectl port-forward` command and run it in a terminal (Red Skull
runs in the cluster, so it can't start one for you). Your browser checks every 5 seconds. An app gets a port when
its Service has the `redskull.dev/local-port` annotation or is in the `redskull.local-ports` setting (the dev
overlay lists each repo's `make port-forward` port). The column is hidden while the details panel is open.

## Versions

Each pod row shows the **version** that pod runs, in the *Version* column (sortable): pods of one app can run
different versions, e.g. during a rollout or when a rollout is stuck. The version comes from the pod's
`app.kubernetes.io/version` label (or a plain `version` label). Without one, Red Skull uses the image tag of the app's
main container: the container named after the app, else the first one. So `pgaas:0.14.1` gives `0.14.1`, an untagged
image gives `latest`, and a digest-only image gives `@` plus 12 hex digits. While pods of one app run different
versions, their version cells turn amber and the app row gets an amber `2 versions` chip (hover for each version
with its pod count, e.g. `0.14.0 ×1` `0.14.1 ×2`), so it shows while the app is collapsed too. An app scaled to 0
has no pods, so its row shows the version of its workload. The pod details show it too.
The filter box matches versions too.

## Finding pods

- **Filter box:** matches the pod, namespace, status, node, image or version.
- **Sortable columns:** pod, status, restarts, node, age. Sorting applies within each app.
- **Status as in `kubectl get pods`:** `Running`, `CrashLoopBackOff`, `ImagePullBackOff`, `Init:…`, `Terminating`, `Evicted`, and so on.
- **Live refresh** every 5 s. Click *live* in the status bar to freeze the view.
- **Links:** the URL holds the namespace, filter, pod, tab and container, so any view can be shared.

## Actions (ADMIN)

The pod details header has **↻ Restart pod**, **⟳ Restart all (N)** and **⇅ Scale** (or **🗑 Delete pod** for a pod
nothing would recreate).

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

**Scaled to 0.** A Deployment or StatefulSet at 0 replicas has no pods, but it stays in the list (tagged
*scaled to 0*) with **Scale** for ADMINs to bring it back.

![Scaled to 0 in the list](screenshots/32-scaled-to-zero-list.png)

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
