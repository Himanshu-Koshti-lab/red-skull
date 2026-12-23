# Map and namespaces

The landing page is the **map**: how the apps in the selected namespaces depend on each other, left to right, with
their health. The namespace menu and the search are in the toolbar; the cluster strip sits over the map.
Double-clicking an app opens its pod's [details](pod-details.md).

![Landing page: the map](screenshots/43-map-view.png)

## Namespace menu and header

A URL that names no namespace opens on the **default namespaces**, *infra-dev* and *product-dev* (setting
`redskull.default-namespaces`, see [Configuration](configuration.md)). *All namespaces* still shows everything.

There is no sidebar: the page is the toolbar, the view and the status bar. The toolbar starts with the Red Skull logo.
**Namespaces are picked in a floating menu**: click the name right of the logo (*infra-dev*, *All namespaces* or *N namespaces*, with a dot for their worst pod health).

- **Namespaces:** *All namespaces*, then every namespace with its pod count and a dot showing its worst pod health:
  green healthy, amber pending, coral failing, grey completed, hollow empty. **Click a namespace to add it to
  the view, click it again to remove it**: the map and the cluster strip cover all the selected
  namespaces (the URL keeps them as `?ns=a,b`). Removing the last one shows all namespaces again; *All namespaces*
  clears the selection. The *Find namespace* box at the top filters the menu (it has the focus when the menu opens).
- **Groups and environments:** namespaces labelled `group` and `env` (`infra-dev` has `group: infra`, `env: dev`)
  are listed under their group, in environment order (dev, qa, stage, prod); unlabelled ones under *other*. Click a
  group heading to show exactly its namespaces. With more than one environment, a chip per environment (*dev*, *qa*,
  ...) shows every namespace of it. Clicking a group or chip again shows all namespaces. Without any `group` label
  the list stays flat.
- The menu stays open while you pick; **Esc** or a click outside closes it. Your session, settings and sign out are
  in the profile menu at the top right.

- **Toolbar** (one row), left to right: the namespace menu (the selected namespace, or *All namespaces*, or
  *N namespaces*, named in its tooltip), the **search box**, *Pause* / *Resume* for ADMINs, *About* and the profile menu.
- **Search:** shows only the apps whose name, namespace or status matches, plus the apps they connect to directly
  (what they call and what calls them), laid out and fitted on their own. Clear it to see the whole map again.
- **Cluster strip** (over the map, top left): an icon per item: the Kubernetes version and nodes (hover for in-cluster or the context and
  the API server), then for the selected namespaces **pods** (with a health bar, and how many are pending or
  failing when any are), **apps** (and how many are scaled to 0), **containers** (how many are not ready, if any)
  and **restarts** (hover for the pod with the most).
- **Status bar** (bottom): *live · every 5 s* (click to pause), when the pods were last updated, *refresh*, and
  whether you can act (*actions on*) or not (*read-only*).

## The map

![Blast radius of an app](screenshots/44-map-blast-radius.png)

- **One node per app.** The app name comes from the first of these labels that is set: `app.kubernetes.io/name`,
  `app`, `k8s-app`, `app.kubernetes.io/instance`, `component`; else the owning workload's name. **Companion
  workloads** named `<app>-…-agent` in the same namespace (for example `hawkeye-pgaas-agent`) fold into their app.
- **Columns:** apps nobody calls on the left (*entry points*), the foundations everything leans on (databases,
  brokers, identity) on the right.
- **Click an app** for its blast radius: what it needs (cyan) and what breaks if it goes down (rose). The side panel
  shows its pods (version, ready, status, restarts, age, node, IP, port-forward, containers), what it calls and what
  calls it. **Double-click** opens its pod's details. Drag to pan, scroll to zoom, **Esc** clears.
- **At risk:** an app whose dependency, directly or down the chain, is failing or degraded.
- **Port-forward:** a green `:8195` in the pod details means it is forwarding on this machine (click to open it);
  a hollow `:8102 copy` copies the `kubectl port-forward` command. An app gets a port when its Service has the
  `redskull.dev/local-port` annotation or is in the `redskull.local-ports` setting.
- **Versions:** from the pod's `app.kubernetes.io/version` (or `version`) label, else the image tag of the app's main
  container.

## Actions (ADMIN)

Restart and scale are on the map: pick an app, then the side panel's **Pods** tile has − / + (its replicas) and
the **Restarts** tile restarts the pods ticked in its pod list, or with none ticked the whole app. The pod details
header has **🗑 Delete pod** for a pod nothing would recreate.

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

**Scaled to 0.** A Deployment or StatefulSet at 0 replicas has no pods, but it stays on the map (a dashed app,
*scaled to 0*); its Pods tile's **+** brings it back.

**Pause and resume a namespace.** With exactly one namespace selected, the top bar has **⏸ Pause <namespace>**: it
scales every running Deployment and StatefulSet of that namespace to 0, for example a qa environment nobody is using,
to free its memory. You type the namespace name to confirm. Each workload remembers its replica count in the
annotation `redskull.dev/paused-replicas`; **▶ Resume <namespace>** brings them all back. A workload scaled up while
paused (a redeploy, or Scale) keeps that count. Volumes, Secrets, Services and DaemonSets are not touched. The namespace
menu tags a paused namespace *paused*. Kubernetes' own namespaces (`kube-system`, ...) and the namespace Red Skull runs in
can't be paused.

Each one asks for confirmation, is checked again on the server, and is recorded with your user name, success or
failure, in table `rs_action_event` and in the server log. Viewers see no buttons. Turn actions off for everyone with
`REDSKULL_ALLOW_ACTIONS=false` (see [configuration.md](configuration.md)).

## As a viewer

![Viewer landing page](screenshots/12-viewer-landing.png)

The same console, without the action buttons. The profile menu shows `VIEWER` and *Read-only · secrets masked*.

*See also:* [pod-details.md](pod-details.md) · [api.md](api.md#cluster-and-pods)
