# Pod list

The landing page: namespaces in the sidebar, the stat cards, and every pod grouped by namespace and application.
Clicking a pod opens its [details](pod-details.md).

![Landing page as admin](screenshots/02-dashboard.png)

## Sidebar and header

- **Namespaces:** *All namespaces*, then every namespace with its pod count and a dot showing its worst pod health:
  green healthy, amber pending, coral failing, grey completed, hollow empty. Click one to filter the list. A
  *Find namespace* box appears when there are more than 8.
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

## Finding pods

- **Filter box:** matches the pod, namespace, status, node or image.
- **Sortable columns:** pod, status, restarts, node, age. Sorting applies within each app.
- **Status as in `kubectl get pods`:** `Running`, `CrashLoopBackOff`, `ImagePullBackOff`, `Init:…`, `Terminating`, `Evicted`, and so on.
- **Live refresh** every 5 s. Turn off *Live* to freeze the view.
- **Links:** the URL holds the namespace, filter, pod, tab and container, so any view can be shared.

## As a viewer

![Viewer landing page](screenshots/12-viewer-landing.png)

The same console. The sidebar shows `VIEWER` and *Read-only · secrets masked*.

*See also:* [pod-details.md](pod-details.md) · [api.md](api.md#cluster-and-pods)
