# Changelog

All notable changes to Red Skull. Versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.17.1] - 2026-12-23
### Changed
- In kind, the Port column knows EDS and ERS by their new Service names, `event-data-service` and `event-register-service`.
- **Pod card on the map:** the facts are equal cells (Version, Ready, Restarts, Age, Node, IP, Port, Containers), as
  many to a row as the panel's width fits (each at least 96 px wide), label over value, instead of label-value pairs with a half-empty right side.


## [1.17.0] - 2026-12-23
### Added
- **Standalone box on the map.** Apps in the selected namespaces that talk to no other app (and that no app talks to)
  used to be left off the map, so with the List view gone they could not be opened at all. They now sit in one dashed
  **Standalone** box under the connected apps (at the top when nothing is connected), with the same cards, details
  and actions. The search filters the box too.
- **Rollout history and rollback.** Picking a Deployment's app on the map shows its **History**, collapsed to one
  line with the live version (`● 1.11.1`); open it for a grid of the last 4 revisions (ReplicaSets), each with its
  version (the image tag), who did what (`kubernetes.io/change-cause`) and age, the live one marked. Open or closed
  is remembered. ADMINs can **roll back** to any earlier revision (like `kubectl rollout undo --to-revision`), with a confirm
  showing the image now and after; audited as `ROLLBACK`. Restart and rollback now record who did them in
  `kubernetes.io/change-cause`. New API: `GET …/workloads/{kind}/{name}/history`, `POST …/rollback`. No RBAC change
  (ReplicaSets were already readable).

### Changed
- **Map search filters.** The header search shows only the matching apps and the apps they connect to directly
  (what they call and what calls them), laid out and fitted on their own; the connected apps are a little quieter
  than the matches. It used to fade the rest of the map. Clear the search to see everything again.
- **Cluster strip on the map.** The strip (k8s version, nodes, pods, apps, containers, restarts) sits over the map at
  the top left with a transparent background, so the header is one row, also in a half-screen window.
- **About uses the whole width** on a large screen (it stopped at 1180 px).

### Removed
- **List view.** The map is the only view: the ☰ List / ⇶ Map switch is gone, and old `?view=list` links open the
  map. Everything the list did is on the map: pods (version, status, node, IP, port-forward, containers) in the app's
  side panel, restart and scale in its tiles, apps scaled to 0 as dashed nodes, and **🗑 Delete pod** (pods nothing
  would recreate) in the pod details. Docs: *Pod list* is now *Map and namespaces*; the four list screenshots are gone.
- **Map legend.** The strip at the bottom of the map (needs / breaks if it fails / via sidecar / apps that rely on it /
  at risk, and the click / drag / zoom hints) is gone, so the map has the whole area.

## [1.16.2] - 2026-12-23
### Changed
- **Bolder text.** The base font weight is 500 instead of 400, so body text no longer looks faint.

## [1.16.1] - 2026-12-22
### Added
- **Pod details on the map.** Picking an app shows each of its pods in the side panel with what the list shows:
  version, ready, status, restarts, age, node, IP, port-forward and containers.
- **Restart and scale from the map.** For ADMINs (actions on): the Pods tile has − / + (the app's replicas, one step
  at a time; 0 asks to type the name) and the Restarts tile a restart button: the pods ticked in the list below, or
  with none ticked a rollout restart of the app. Every action is confirmed and audited.

### Changed
- **The map is the default view.** `?view=list` opens the list; old `?view=map` links still work.
- **Logs are unwrapped by default:** long lines scroll sideways (the *wrap* checkbox turns wrapping on).
- *Calls directly* and *Called by* in the map's side panel are two-up cards (name over how it connects) instead of one
  wide row each.
- The map's side panel no longer lists *Standalone* apps (apps with no connection to another app).
- The pod panel opened from the map no longer has Restart / Scale buttons (they are in the app's tiles); the list keeps
  them.

## [1.16.0] - 2026-12-22
### Added
- **About** (`ⓘ About` at the top right, `#about`): how an app shows up in Red Skull. A moving diagram plays the messages
  between your app and Red Skull in order, followed by the steps with copyable snippets, code examples and a
  who-talks-to-whom table. No API change.

### Removed
- **Dark theme.** Red Skull is light only: the Dark / Light switch is gone from the login page and the profile menu,
  and a saved `red-skull.theme` choice is ignored. The map uses its light (smoke blue) look.

### Changed
- **Docs screenshots retaken in the light theme** against the current UI (toolbar with namespace menu, no sidebar).
  The separate light/dark copies and the sidebar shots are gone: 32 screenshots instead of 39.

## [1.15.0] - 2026-12-19
### Changed
- **Ocean-blue palette.** The accent is now the shared scale `#0077b6 #0096c7 #00b4d8 #48cae4 #90e0ef #ade8f4
  #caf0f8` (cyan on dark with dark text on solid buttons, deep ocean blue on light), like Vault Manager 2.5.0.
  Highlights, glows, the avatar and the favicon follow it; status colours are unchanged.
- **Light theme by default.** Until you pick one with the Dark / Light switch, the app opens in the light theme
  (it used to follow the system setting). A saved choice is kept.
- **pgaas-agent runs as a sidecar in Red Skull's pod**, like in every other app (EDS, ERS, Falcon, Hawkeye, Heimdall,
  RPaaS, Vault Manager), instead of as a Deployment of its own. It starts before Red Skull (native sidecar: an init
  container with `restartPolicy: Always`) and listens on 9080 in the pod; Red Skull now shows itself as `2/2`.
  A pod has one ServiceAccount and the app needs `red-skull`, so the agent runs as `red-skull` too: its Role (create
  Secrets in the namespace, read/patch `red-skull-db`) is now bound to that account, and `red-skull-pgaas-agent`
  (the ServiceAccount) is gone. The Service `red-skull-pgaas-agent` keeps its name and port 8080 (now selecting the
  Red Skull pod, `publishNotReadyAddresses` on), so the PGaas registry entry is unchanged. `make deploy` deletes the
  old agent Deployment and ServiceAccount. Its logs: `kubectl logs deploy/red-skull -c pgaas-agent`.

## [1.14.0] - 2026-12-19

### Changed
- **Namespaces are picked in a floating menu.** The namespace name next to the logo in the toolbar (with a health dot and
  a ▾) opens a menu with *Find namespace*, the environment chips, *All namespaces* and every namespace under its
  group (health, pod count, *paused*, *terminating*). Clicks work as in the old sidebar: a namespace is added or
  removed, a group or environment shows exactly its namespaces. Esc or a click outside closes it.
- **The sidebar is gone**: the views use the full width of the window. The Red Skull logo starts the toolbar, left of
  the namespace menu. Collapsing (« », Ctrl+B) went with it.
- **Companion apps are listed under their app** in the List: `hawkeye-pgaas-agent` shows under *hawkeye* (after
  hawkeye's own pods, with its workload as one more tag), not as an app of its own. The rule is the Map's
  (`<app>-…-agent` in the same namespace), now shared in `apps.ts`. The app's version comes from its own pods, so an
  agent on another version doesn't show *2 versions*.
- **The pod list's top bar is gone**: no *Expand* / *Apps* / *Namespaces* buttons and no *N pods match* note. Each
  namespace and app row still collapses on a click.

## [1.13.0] - 2026-12-19

### Changed
- The views (List, Map) and the pod panel fill the space edge to edge. The 20 px padding, the 12 px gaps and
  the card frame (border and rounded corners) round the main content are gone. One 1 px line separates the sidebar,
  the toolbar and an open pod panel from the view.

### Removed
- **Graph view** (✦ Graph, `?view=graph`), with its API `GET /api/topology` (`TopologyService`). The view switch is
  now ☰ List / ⇶ Map; an old `?view=graph` link opens the List. The ClusterRole no longer reads PersistentVolumeClaims
  or Ingresses, which only the graph used.

### Fixed
- **Map: every pod of an app in the side panel.** Clicking an app showed a single *Open pod* button for its first pod,
  so after scaling to 2 the second pod (its logs, env, events) could not be opened from the map. The panel now lists
  **Pods N**, one row per pod with its health, status and restarts; click a row to open that pod. Long pod names are
  cut from the start, so the part that tells pods apart stays visible.

## [1.12.0] - 2026-12-18

### Added
- **Map view** (⇶ Map, next to List and Graph; `?view=map`): which app depends on which, as a left-to-right flow.
  One node per app (`<app>-…-agent` workloads fold into their app), entry points on the left, the foundations
  everything leans on (databases, Kafka, identity) on the right; cycles such as pgaas ↔ heimdall share a column.
  Each node shows health, namespace, pods, restarts and a badge with how many apps rely on it. Clicking an app shows
  its **blast radius**: what it needs, down the chain, in cyan, and what breaks if it fails in rose, with animated
  links; the side panel lists direct calls (and where they were found), callers and both chains. With nothing
  selected the panel ranks the apps by blast radius and shows the **health ripple**: apps whose dependencies are
  failing or degraded are marked at risk. The filter highlights instead of hiding; apps outside the selected
  namespaces show faded; apps without any connection are listed as Standalone. Double-click opens the app's pod.
  The side panel's width is draggable by its left edge (kept per browser; double-click the edge to reset). In the light
  theme the map is smoke blue, with darker namespace colours, instead of the dark space background.
  Pan by dragging (from anywhere, nodes too: a click still selects) and zoom with the wheel around the pointer, the
  − / + / fit buttons at the bottom right, or the keys + - 0. The map fits the canvas until you pan or zoom, and rows
  spread out to use the canvas' height, so links overlap less. Namespace names on the nodes read in the plain text
  colour (the stripe keeps the namespace colour).
  Clicking an app on the map while a pod is open closes the pod panel and shows that app in the map's side panel (it
  no longer stays on the previous pod).
- **Pod panel width is draggable** (every view): drag its left edge; the list, graph or map beside it takes the rest.
  Kept per browser; double-click the edge to go back to the default split.

### Changed
- **kind dev runs the Spring profile `dev`** (`SPRING_PROFILES_ACTIVE=dev` in `deploy/overlays/dev/`), and **quick login
  is off**: the login page no longer lists accounts with their passwords, in kind or locally. The `dev` profile only
  sets known seed passwords for users not yet in the database. `REDSKULL_SECURITY_DEV_QUICK_LOGIN=true` still turns
  quick login on for a local run.

## [1.11.0] - 2026-12-18

### Changed
- **Profile menu at the top right.** Your avatar at the right end of the toolbar opens a menu with who you are (name,
  role, what the role may do), the **Dark / Light** switch, **Settings** and **Sign out**. It closes on Escape or a
  click elsewhere. Failed sign-in attempts since your last login show as an amber dot on the avatar and a line in the
  menu. The sidebar no longer has the session block at its foot (nor the collapsed rail's avatar, theme and sign-out
  icons): it is namespace navigation only. Below 1600 px the cluster strip hides its grey notes (still in the
  tooltips) so the toolbar stays on one row.

## [1.10.0] - 2026-12-18

### Added
- **Sign in with Heimdall** next to the password login (OpenID Connect, Spring Security oauth2Login, PKCE). On when
  `REDSKULL_HEIMDALL_CLIENT_SECRET` is set. Roles by Heimdall account id (`REDSKULL_HEIMDALL_ADMINS` /
  `_VIEWERS`); other accounts are refused with their id shown. Heimdall users have no password to change here.
  `GET /api/auth/options`, `provider` in `/api/auth/me`, optional Secret `red-skull-heimdall`, `make heimdall-secret`.

## [1.9.0] - 2026-12-13

### Added
- **Port column in the list** (after IP): the main apps (Hawkeye, PGaas, Red Skull, ...; no agents or databases)
  with their local port: green, click to open when forwarding on this machine, else click to copy the
  `kubectl port-forward` command. Apps come from the Service annotation `redskull.dev/local-port` or the new setting
  `redskull.local-ports` (the dev overlay lists every repo's `LOCAL_PORT`). New endpoint `GET /api/ports`.
- **Default namespaces:** a URL that names none opens on *infra-dev* and *product-dev* (new setting
  `redskull.default-namespaces`, returned in `/api/cluster`).

### Changed
- **List: the version is shown per pod, not per app.** A new sortable *Version* column on each pod row, since pods
  of one app can run different versions (a rollout under way or stuck). The app row no longer repeats the version;
  when its pods differ it shows an amber `N versions` chip (hover for the counts) and those pods' versions turn
  amber. Apps scaled to 0 still show their workload's version.

### Fixed
- **Signing in no longer signs you out of Hawkeye (and the other apps on localhost).** The session cookie is now
  `REDSKULL_SESSION` instead of `JSESSIONID`. Browsers scope cookies by host, not port, so every Spring app reached on
  `localhost:<port>` shared one `JSESSIONID` and each sign-in replaced the other app's session. Existing sessions end
  once with this upgrade.

## [1.8.0] - 2026-12-13

### Fixed
- **Toolbar title with several namespaces** no longer shrinks to `2 namesp…`: their names moved to its tooltip.

### Changed
- **UI revamp, each fact said once (as in PGaas).** The top bar, the six stat tiles and the cluster pills become one
  **toolbar**: the namespace, the filter box (moved up from the list and the graph), a compact **cluster strip**
  with an icon per item (Kubernetes version and nodes, pods with a health bar, apps with how many are scaled to 0,
  containers, restarts), Pause / Resume and the List / Graph switch. *Live* and *Refresh* move to a
  **status bar** with the last update time and *actions on* / *read-only*.
- **Removed duplicates:** the context crumb and the `mode in-cluster` pill, the namespace / app / pod counts above
  the list and the graph, the namespace group row when only one namespace is shown, an app's totals when it has
  one pod, the sidebar's *N selected ✕*, group heading counts and dots, the single *dev* chip and the "Click to add
  or remove" hint. The session's sign-in times and idle limit live only in Settings → Sign-in details (idle limit
  added there).
- **RBAC:** `get, list` on PVCs and Ingresses, and on the apps workloads in the read rules (`patch` stays an
  action), for the graph view. Re-apply the ClusterRole.
- **Graph: apps are circles that open into their resources.** Each app is a circle with its kind, name, version
  and health (Healthy / Degraded / Failing / Scaled to 0 / No pods, pods ready), the circle in the health colour and
  an outer ring with one segment per pod. Clicking a circle opens it in place into its resource card (below) and
  shows its details; the card's title bar closes it. ⊞ / ⊟ open or close every app. Connections run circle to
  circle while apps are closed. An open card is a tree: each owner straight above its pods, each pod above the config
  only it uses, links straight down with square bends. Apps are layered by their connections (caller above what
  it calls) and linked by square lines. A link from an open app leaves over its card's top edge and runs beside it, never
  through its resources.
- **Graph: a map of Kubernetes resources.** The graph view now shows, per app card inside each namespace box, its
  Ingresses, Services, Deployment / StatefulSet / DaemonSet, current ReplicaSets, pods, ConfigMaps, Secrets and PVCs,
  linked the way Kubernetes links them (owner, Service selector, Ingress rules, volumes / env / envFrom), plus the
  configured connections between apps as dashed lines from a workload to the Service it reaches. Clicking a resource
  lights up its links and ownership chain and shows its details (the app panel with Restart / Scale for pods and
  workloads). New endpoint `GET /api/topology?namespaces=a,b`. Secrets are known only by the names pod specs give;
  they are never listed or read.
- **Connections say when a sidecar holds them:** `/api/connections` adds `sidecars` (the sidecar containers whose
  config names the Service) and `direct` (the app's own containers do too); `via` notes `(sidecar <name>)`.

### Fixed
- **Pods with a native sidecar showed as `Init` forever.** An init container with `restartPolicy: Always` (a
  Kubernetes sidecar, like pgaas-agent inside Falcon's pod) never finishes, so Red Skull treated the pod as still
  starting. Once the sidecar has started it now counts as a running container, as `kubectl get pods` does: status
  `Running`, ready `2/2` instead of `1/1`. A sidecar that hasn't started still shows `Init:<reason>`. Containers carry a
  new `sidecar` flag and the UI tags them **sidecar** instead of **init**; the log viewer opens the app's container,
  not the sidecar.

### Added
- **Collapsible sidebar**, as in PGaas: **«** next to the brand (or Ctrl+B / ⌘B) folds it into a 60 px rail. The rail
  shows all namespaces, the groups with their health dot, the environments, the avatar (Settings), a one-button theme
  switch and sign out, each named in its tooltip. **»** expands it. The choice is kept in this browser
  (`red-skull.sidebar-collapsed`).

## [1.7.0] - 2026-12-06

### Added
- **Prometheus metrics** on `/actuator/prometheus` (public, like health), with HTTP latency histograms, read by the monitoring stack. `infra-dev` gets the NetworkPolicy `allow-monitoring`.

## [1.6.1] - 2026-12-06

### Fixed
- **Red Skull failed to start** after the pause/resume change (#19): `WorkloadService` gained a second constructor, so
  Spring could not pick one ("No default constructor found"). The public one is now `@Autowired`, and a new test
  builds the bean the way Spring does.

### Added
- **Pause and resume a namespace.** With one namespace selected, ADMINs get **⏸ Pause** (scales every Deployment
  and StatefulSet to 0, remembering each replica count in the annotation `redskull.dev/paused-replicas`) and
  **▶ Resume** (brings the counts back). For environments nobody is using, such as qa, to free their memory. Pausing
  asks to type the namespace name; Kubernetes' namespaces and Red Skull's own are refused. A paused namespace is
  tagged *paused* in the sidebar. Audited as `PAUSE` / `RESUME`. New endpoints `GET /api/pause-states`,
  `POST /api/namespaces/{ns}/pause` and `/resume`.
- **`make metrics-server`** (also run by `make cluster`): `kubectl top` on the kind cluster.

### Changed
- **Less memory.** The JVM now uses the serial GC, the C1 compiler only and 512 KiB thread stacks, with the heap at
  60 % of the limit. Memory request 192 → 320 Mi (it used ~310 Mi, so it was under-reserved), CPU request 50 → 25m.

## [1.6.0] - 2026-12-06

### Added
- **Namespaces grouped by group and environment.** Namespaces with the labels `group` and `env` (`infra-dev`:
  `infra` / `dev`) are listed under their group in the sidebar, with a pod count and health dot per group.
  Environment chips above the list show every namespace of one environment. A click on a group or chip shows
  exactly those namespaces; a second click shows all again. `GET /api/namespaces` returns `group` and `env`.

### Changed
- **The `infra-dev` namespace gets its network policy, quota and container defaults** (in
  `deploy/overlays/dev/namespace.yaml`, the same as in every infra repo). `make deploy ENV=qa|prod` stops with an
  error: one Red Skull watches every environment. Screenshot retaken with dev, qa and prod.
- **In kind, Red Skull runs in `infra-dev`** (platform-docs#13), shared with PGaas and the other infra apps,
  instead of its own `red-skull` namespace. One Red Skull per cluster. The manifests use Kustomize:
  `deploy/base/` and `deploy/overlays/dev/` (namespace, the agent's PGaas address, dev quick login on).
  `make deploy ENV=dev` is the default; `make undeploy` keeps the shared namespace. `scripts/pgaas-db.sh` reads
  from `infra-dev` (`REDSKULL_NS` to change it). Starts fresh: new users and an empty database from the new PGaas.

## [1.5.0] - 2026-12-06

### Added
- **Restart pod, restart all, scale and delete pod** (ADMIN). In the pod details header and the graph's details
  panel. *Restart pod* replaces only that pod (its controller recreates it, the others keep running); *Restart all
  (N)* is a rollout restart of the Deployment, StatefulSet or DaemonSet; scale sets 0–50 replicas; *delete pod* is
  for pods nothing recreates. Every action asks for confirmation (a typed name for a pod that won't come back or for
  scaling to 0) and is audited, refusals included, in the new table `rs_action_event` and the server log.
  Switch: `REDSKULL_ALLOW_ACTIONS`. RBAC gains `get, list, patch` on apps workloads and `delete` on pods.
- **Apps scaled to 0 stay visible**: in the list (tagged *scaled to 0*) and the graph (an empty dashed circle), with
  Scale for ADMINs to bring them back. New endpoint `GET /api/scaled-down`.

### Fixed
- **Red Skull shows its own version.** The image was always tagged `red-skull:dev`, so the console listed itself as
  `dev`. `make image` / `make deploy` now tag it with the version in `backend/pom.xml` (`red-skull:1.5.0`), and the
  manifest names that tag.

## [1.4.0] - 2026-12-06

A graph view of the cluster, several namespaces at once, and the version each app runs.

### Added
- **App versions.** Each pod now carries a `version` (its `app.kubernetes.io/version` or `version` label, else the
  main container's image tag). The list shows it as a chip on each app row, the graph under each app's name and in
  its details panel; apps whose pods run different versions (mid-rollout) show each one with its pod count, in
  amber. The filter box matches versions.
- **Select several namespaces.** Clicking a namespace in the sidebar adds it to the view, clicking again removes
  it; the list, stat cards and graph cover the selection (`?ns=a,b` in the URL). *N selected ✕* clears it.
- **Graph view of the landing page.** A **☰ List / ✦ Graph** switch in the header (kept in the URL as
  `?view=graph`) shows the cluster as a space map: namespaces are big circles, apps smaller circles inside them,
  pods dots inside their app, all coloured by health. Arrows show app-to-app connections found in env vars and
  ConfigMaps that name another app's Service (`GET /api/connections`; Secrets are not read, and no values are
  returned). Pan, zoom, drag apps and namespaces; click any circle for its details bottom right (a panel you can
  resize by its edges or corner). The ClusterRole now also needs `list` on `services`.
- **`make port-forward`** opens the cluster's Red Skull on `http://localhost:8091` (`LOCAL_PORT` to change it), like
  the other apps' Makefiles.

### Changed
- **Settings dialog.** The sidebar's *Change password* button is now **Settings**. It opens a dialog with two
  tabs: **Sign-in details** (moved off the landing page, where it was a temporary `dev` panel) and **Change
  password**. The landing page now starts with the stat cards.
- **Docs reorganised.** The README is now short: what Red Skull is, three screenshots, and how to run it. The
  fresh-machine setup moved to `docs/getting-started.md`. `features.md` is split into `sign-in.md`, `pods.md` and
  `pod-details.md`. `TODO.md` is now `roadmap.md`, with the 1.2.0 and 1.3.0 items ticked off. Each page covers one
  topic, settings are listed only in `configuration.md`, and the index in `docs/README.md` groups pages by audience.
  Stale notes are fixed: sign-in history is in PostgreSQL, not memory; the code layout now includes the
  database-backed security classes, `theme.tsx`, pgaas-agent and `scripts/pgaas-db.sh`.

## [1.3.0] - 2026-12-05

Light theme and JetBrains Mono: the console now looks like PGaas.

### Added
- **Light theme with a Dark / Light switch**, the same as PGaas's: in the sidebar (above *Change password* /
  *Sign out*) and at the top right of the sign-in page. The light theme uses soft grey surfaces, never pure white.
  Colours fade over 0.25 s when switching. The choice is kept in the browser (`localStorage`, key
  `red-skull.theme`); until you pick one, Red Skull follows the OS setting. Applied before first paint, so no flash.
- **JetBrains Mono everywhere.** The whole UI uses JetBrains Mono, bundled with the app
  (`@fontsource-variable/jetbrains-mono`), so it looks the same on machines without the font installed.

### Changed
- All colours in `index.css` are design tokens now, so each theme is one block of variables.

## [1.2.0] - 2026-12-05

Users move from configuration and memory into PostgreSQL, provided by PGaas.

### Added
- **Database from PGaas**: Red Skull is in the PGaas registry (`red-skull/dev`). A pgaas-agent next to it (`deploy/30-pgaas-agent.yaml`) gets `red-skull-dev-host-request-db` and writes the Secret `red-skull-db`. Flyway creates the tables `rs_user` and `rs_login_event`. Run `make pgaas-token` once with the token a PGaas admin issues.
- **Users in the database** with **bcrypt** hashes (cost 12). Configured users are seeds, created on first start; after that the database is the source of truth.
- **Change password** (sidebar). Both passwords are RSA-OAEP encrypted with one single-use nonce, and plain-text fields are rejected. Policy: at least 12 characters, not the username, not the current password.
- **Lockout**: 5 wrong passwords in a row lock the account for 15 min. The lock is checked before the password, and a wrong current password on password change counts too.
- **Rate limiting**: 10 sign-in / password-change attempts per client address per 5 min, then `429` + `Retry-After`.
- **Sign-in history in the database** (survives restarts), including lockouts, refused attempts and password changes. New endpoint `GET /api/auth/history`.
- **Temporary *Sign-in details* panel** on the landing page (development aid, to be removed later).
- `scripts/pgaas-db.sh`: `make backend` / `make run` use the same PGaas database from kind.

### Changed
- `REDSKULL_ADMIN_PASSWORD` / `REDSKULL_VIEWER_PASSWORD` (Secret `red-skull-auth`) are seed passwords only.
- Dev quick-login lists a seed account only while its seed password still works.
- Plain-text login attempts now get `400` (was `401`).

### Upgrading from 1.1.0
PGaas must run in the cluster with `red-skull/dev` in its registry. Then `make pgaas-token` and `make deploy`. The existing `red-skull-auth` passwords become the users' first passwords.

## [1.1.0] - 2026-12-05

UI redesign. No API or backend changes.

### Changed
- New Red Skull look: charcoal surfaces with a crimson accent. Failing status uses coral so it stays distinct from the brand red.
- A sidebar replaces the namespace dropdown. It lists every namespace with its pod count and worst-health dot, and shows a find box when there are more than 8 namespaces.
- The session details (role, sign-in, previous login, idle limit, failed attempts) moved from the landing-page card into the sidebar footer, with *Sign out*.
- The header shows `context / namespace`, k8s version, node count, a Live/Paused toggle and Refresh. Six stat cards sit below it.
- The pod list's search box and Expand / Apps / Namespaces control moved into the list header. App rows drop their details in split view so they fit.
- The pod panel header shows namespace, app, node and age.
- The UI fetches pods for all namespaces once and filters in the browser, so the sidebar can show per-namespace health.
- Docs screenshots retaken.

### Added
- `API_TARGET` env var for the Vite dev proxy, e.g. `API_TARGET=http://localhost:8091 npm run dev` against the in-cluster deployment.

## [1.0.1] - 2026-12-04

No application changes. Documentation and tooling only.

### Added
- Fresh-Linux setup guide in `README.md`: Docker, kubectl, kind, a local cluster, then Red Skull in-cluster or in dev mode (Ubuntu/Debian and Arch).
- `docs/` folder: features (with screenshots), deployment, configuration, security, API, development, troubleshooting.
- `docs/TODO.md` roadmap: deployment management, env & config management, YAML, networking, observability, SSO, HA.
- `deploy/kind-cluster.yaml` and `make cluster` (1 control plane + 2 workers).
- This changelog.

### Removed
- Demo workload (`deploy/demo.yaml`) and the `make demo` target.

## [1.0.0] - 2026-12-04

First release.

- Pods grouped by namespace › application, with kubectl-style status, health counters and live refresh.
- Live container logs over SSE (tail, previous, timestamps, search, pause, download).
- Declared env (ConfigMap / Secret / fieldRef / resourceFieldRef resolved) and runtime env via exec, with Secret masking.
- Pod overview and events.
- Sign-in with ADMIN / VIEWER roles; login details on the landing page.
- Password RSA-OAEP encrypted in the browser with a single-use challenge; plain passwords rejected.
- Dev-profile quick login.
- Dockerfile, in-cluster manifest with RBAC, Makefile.

[Unreleased]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.17.0...HEAD
[1.17.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.16.2...v1.17.0
[1.16.2]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.16.1...v1.16.2
[1.16.1]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.16.0...v1.16.1
[1.16.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.15.0...v1.16.0
[1.15.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.14.0...v1.15.0
[1.14.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.13.0...v1.14.0
[1.13.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.12.0...v1.13.0
[1.12.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.11.0...v1.12.0
[1.11.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.10.0...v1.11.0
[1.10.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.6.1...v1.7.0
[1.6.1]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/Himanshu-Koshti-lab/red-skull/releases/tag/v1.0.0
