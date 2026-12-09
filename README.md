# sysmlv2-visualizer

[![CI](https://github.com/linusseiffert/sysmlv2-visualizer/actions/workflows/ci.yml/badge.svg)](https://github.com/linusseiffert/sysmlv2-visualizer/actions/workflows/ci.yml)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL_3.0--or--later-blue.svg)](LICENSE)

Automatic diagrams for textual SysML v2 models, served as a self-hosted web app with a REST API.

| Interconnection view | General view |
|---|---|
| <img src="docs/images/interconnection.svg" alt="Interconnection view of the example vehicle: parts with ports, a fuel flow, an interface and a binding" width="300"> | <img src="docs/images/general.svg" alt="General view of the example vehicle package: definitions, composition, specialization, typing and satisfy relations" width="560"> |

*Both diagrams are generated from [`examples/vehicle/vehicle.sysml`](examples/vehicle/vehicle.sysml) without any manual layout.*

## Purpose

SysML v2 models are written as text (`.sysml`), but reviewing structure and connections is much
easier in diagrams. This tool parses a multi-file SysML v2 project with the
[OMG SysML v2 Pilot Implementation](https://github.com/Systems-Modeling/SysML-v2-Pilot-Implementation)
and generates diagrams in a notation close to the SysML v2 standard. Nothing has to be drawn by hand.

- **Views:**
  - *General*: packages, definitions, usages, specialization, typing, satisfy, dependency, allocation.
  - *Interconnection*: parts, ports with direction, connections, interfaces, bindings and flows, including inherited structure marked `^`.
  - *Action flow*: sub-actions with parameters as pins, start/done, fork/join, decide/merge, successions (with guards), flows and bindings; optional swimlanes per performing part.
  - *Sequence*: lifelines, activations and messages. Explicit `message` declarations are used when present; otherwise the sequence is derived from an action: the parts that `perform` its actions become lifelines and flows between them become (dashed, marked) messages.
  - *Cases*: use cases inside a subject boundary, actors, «include»; analysis and verification cases with subject, actors, objective and «verify».
  - Every view can be opened on every element, a package or the whole model. Where the element has no such diagram itself, the view shows the diagrams of all elements below it, one frame each, nested in their packages (elements already drawn inside another frame get none of their own).
  - *Requirements*: requirement trees (each requirement its own box with ID, name and its text wrapped to a few lines; sub-requirements joined by ⊕ containment lines), «satisfy» from parts, «verify» from verification cases, «derive», «refine» and dependencies. A requirement usage typed by a requirement definition shows the definition's sub-requirements as inherited (`^`), so a satisfy of the usage visibly covers them. A **Table** switch shows the same requirements as a sortable table (ID, name, text, satisfied by, verified by, with satisfy/verify of a containing requirement listed as "via …"), downloadable as CSV.
  - *State machine*: states with their sub-states nested inside, entry/do/exit actions, the initial transition from a start dot, final states, transitions labelled `trigger [guard] / effect` (self transitions included); the sub-states of a parallel state are drawn as dashed regions. Opened on a part, it shows the state machines the part exhibits.
  - *Model views*: `view` usages in the model are listed under **Model views** in the toolbar (and in the tree). Each opens the diagram of its view definition (`GeneralView`, `InterconnectionView`, `ActionFlowView`, `StateTransitionView`, `SequenceView`, or your own `view def` specializing one of them; others open as General view) with just the exposed elements: `expose X`, `X::*`, `X::**` and `filter` conditions on metaclass (`@SysML::PartUsage`) or metadata (`@Safety`), including filters inherited from the view definition. A General view draws exactly the exposed elements; the other views draw the diagram of each outermost exposed element. The view's viewpoints (doc, stakeholders, concerns) are shown in the details panel.
- **Filter by connection type:** the legend doubles as the filter. Each connection type has its own
  colorblind-safe color on top of the standard line style and arrowheads, and colors can be
  changed per project.
- **Depth:** a global depth slider plus expand/collapse on individual nodes. Connections to hidden
  elements are lifted to the nearest visible ancestor.
- **Readable routing:** ELK layered layout with crossing minimization and separate lanes for
  parallel edges. Routing can be orthogonal, splines or polyline, with a top-down or left-right
  direction, and fan-out as separate lines or a shared trunk.
- **Fast UI:** the server only parses. Filtering, layout (in a Web Worker) and rendering happen in
  the browser, so toggles need no server round-trip. "Lock layout" keeps positions while hiding things.
- **Navigation:** double-click an element (or click it in the model tree) to open it in the same
  view one level down; **Up** (or Backspace) opens the containing level in the same view. If a view
  has nothing to show for an element, the general view opens instead. New diagrams are fitted to
  the window.
- **Editor:** Monaco editor with SysML highlighting, live parser and validation errors, and
  auto-save. Diagram and text are linked both ways: clicking an element shows its source, and the
  cursor position highlights the element in the diagram. The model tree and the editor can be
  hidden (**Tree** / **Code**) to give the diagram more room.
  Autocomplete offers the project's names, standard library names (after `ISQ::` only its
  members) and keywords; Ctrl+click or F12 goes to the definition (standard library files open
  as read-only tabs); hovering a name shows its kind, qualified name, type and doc.
- **Edit in your IDE:** link a folder on your machine as a project. The app reads the files in
  place and redraws the open diagram about a second after you save in your IDE (view, zoom and
  position stay). Linked projects are read-only or read-write, switchable per project. Changes
  made outside the app are picked up for every project.
- **Projects:** create empty or linked projects in the UI; hide or delete projects you don't need
  (such as the vehicle example) from the "…" menu.
- **Export:** SVG, PDF (vector, page size = diagram, ready for LaTeX `\includegraphics`) and PNG from the browser, or as a file from the REST API (`format=svg|pdf`, e.g. to regenerate figures by script). Exports are always in the light theme, without the collapse toggles.
- Light and dark themes, a model tree with search, and hover tooltips plus a details panel showing documentation.

## Installation with Docker (recommended)

**Requirements**

- Docker with Docker Compose
- About 1 GB of RAM for the running container
- x86-64 (`linux/amd64`) or 64-bit ARM (`linux/arm64`, e.g. Apple Silicon, Raspberry Pi 4/5)

### 1. Get the image

**Published image (recommended).** Each release is published on the GitHub Container Registry
for amd64 and arm64; no login is needed:

```sh
docker pull ghcr.io/linusseiffert/sysmlv2-visualizer:latest
```

Tags: `latest`, a release such as `1.0.0`, or `1.0` for the newest `1.0.x`.

**Or build it yourself** (needs internet access during the build for npm packages and the
Pilot Implementation release):

```sh
git clone https://github.com/linusseiffert/sysmlv2-visualizer.git
cd sysmlv2-visualizer
docker build -t sysmlviz:latest .
```

The image contains no models. To update a self-built image: `git pull`, run the same
`docker build` again, then restart the container (step 2).

### 2. Run it with a compose file

A compose file only needs the image name, so it can live anywhere, e.g. next to your models.
Save this as `docker-compose.yml` in a folder of your choice:

```yaml
services:
  sysmlviz:
    image: ghcr.io/linusseiffert/sysmlv2-visualizer:latest   # or sysmlviz:latest if built yourself
    container_name: sysmlviz
    ports:
      # "<host port>:8080": change only the left number to use another port on your machine,
      # e.g. "127.0.0.1:8082:8080" -> http://localhost:8082 (the app inside always listens on 8080).
      # 127.0.0.1: = only this machine; "8080:8080" allows other machines too.
      - "127.0.0.1:8080:8080"
    volumes:
      - ./data:/data                 # projects created in the app, settings, hidden projects
      - /home/me/models:/host        # optional: folders below this one can be linked as projects
    environment:
      LINK_ROOT_LABEL: /home/me/models   # how that folder is shown in the folder browser
    restart: unless-stopped
```

Then, in that folder:

```sh
docker compose up -d          # start
docker compose pull && docker compose up -d   # update to the newest published image
docker compose logs -f        # server log
docker compose down           # stop
```

Open <http://localhost:8080> (or the host port you chose). On first start the empty `./data` folder is seeded with the example
project `vehicle`. If you don't need it, hide or delete it from the "…" menu; it is copied only
once and does not come back (delete `data/projects/.examples-seeded` to get it again).

Relative paths in a compose file are resolved against the folder the file is in, so you can also
start it from anywhere with `docker compose -f /path/to/docker-compose.yml up -d`.

After building the image yourself, `docker compose up -d` recreates the container with it.

**Using the compose file in the repository instead.** `docker-compose.yml` in the repository builds
the image and starts it in one step: `docker compose up --build -d`. It uses `./data` of the
repository and reads the link folder from `SYSML_LINK_ROOT` in a `.env` file next to it (see
`.env.example`).

### Your models

- **Projects in the app:** projects are folders of `.sysml`/`.kerml` files under
  `data/projects/<name>`. Create projects and files with **+ Project** and the editor, or copy
  folders into `data/projects/`.
- **Linked folders (edit in your IDE, view in the app):** mount a folder at `/host` as shown above,
  then use **+ Project → Link a folder** and pick a sub-folder. The app reads its `.sysml`/`.kerml`
  files in place (including sub-folders) and redraws the open diagram about a second after you
  save a file in your IDE.
  - A linked project is **read-only** by default. **Allow editing in the app** (in the dialog or the
    "…" menu) switches it to **read-write**: the app's editor then saves directly into your files.
    Existing files are overwritten in place and keep their owner; new files and folders get the
    owner of the folder they are created in. If a file was also saved in the IDE meanwhile, the app
    does not overwrite it but reloads it.
  - Append `:ro` to the `/host` mount to rule out writing altogether.
  - **Remove linked project** ("…" menu) only removes the link; the folder is not touched.
- **Deleting** a project of the app ("…" menu → **Delete project**) removes its folder with all
  files permanently; **Hide project** only takes it out of the list.

**Configuration** (environment variables)

| Variable | Default (image) | Meaning |
|---|---|---|
| `PORT` | `8080` | HTTP port |
| `DATA_DIR` | `/data` | Folder that holds `projects/` |
| `EXAMPLES_DIR` | `/app/examples` | Projects copied into an empty data folder |
| `SYSML_LIBRARY` | `/app/vendor/sysml.library` | SysML v2 standard library |
| `STATIC_DIR` | `/app/static` | Built frontend |
| `LINK_ROOT` | `/host` | Folder whose sub-folders can be linked as projects (linking is disabled if it does not exist) |
| `LINK_ROOT_LABEL` | value of `LINK_ROOT` | How that folder is shown in the UI (the host path behind the mount) |

To build against a different Pilot Implementation release, pass build args, e.g.
`docker build --build-arg PILOT_RELEASE=2026-09.1 --build-arg PILOT_KERNEL_VERSION=0.63.1 -t sysmlviz:latest .`

> [!WARNING]
> There is no authentication: anyone who can reach the port can read and change all projects,
> and read the model files below the linked folder (and change them in read-write projects).
> Keep the port bound to `127.0.0.1`, or use it only on a trusted network, never on the public internet.

## Local development

**Requirements**

- JDK 21 or newer (`javac`, `jar`)
- Node.js 24 or newer with npm (the render CLI scripts use Node's built-in TypeScript type stripping)
- `curl` and `unzip`, used by `backend/fetch-pilot.sh`

```sh
npm install
backend/run-dev.sh          # downloads the pilot jar on first run, builds and starts the API on :8080
npm run dev                 # Vite dev server on http://localhost:5173 (proxies /api to :8080)
```

By default `run-dev.sh` uses `./data` (gitignored) as its data folder and seeds it from `examples/`.
To link folders while developing, start it with `LINK_ROOT=/home/me/models backend/run-dev.sh`.

Useful commands:

```sh
npm run typecheck           # TypeScript checks for render + frontend
npm test                    # unit and layout-quality tests of the render engine (vitest)
npm run build               # production build of the frontend (frontend/dist)
node render/scripts/render-url.ts <project> <view> <elementId> out.svg   # render a diagram to SVG from the CLI
```

**Releasing** (maintainers): pushing a version tag builds the image for amd64 and arm64, publishes
it to ghcr.io with a build provenance attestation (stored by GitHub; check it with
`gh attestation verify oci://ghcr.io/linusseiffert/sysmlv2-visualizer:<tag> --owner linusseiffert`)
and smoke-tests it on both architectures:

```sh
git tag v1.2.3 && git push origin v1.2.3     # -> :1.2.3, :1.2, :latest
```

When the smoke tests pass, a GitHub release page is created with the commits since the previous
release. To publish your own notes instead, create the release page (or a draft) for the tag
before pushing it, or edit the generated page afterwards.

## Architecture

| Part | Folder | Technology |
|---|---|---|
| API and parser | `backend/` | Java 21, JDK HTTP server, OMG Pilot Implementation (Xtext/EMF), Gson |
| Diagram engine | `render/` | TypeScript: filtering, depth and lifting, ELK layout, SysML SVG notation |
| Web UI | `frontend/` | React, Vite, Monaco editor, elkjs in a Web Worker |
| Parser spike | `tools/spike/` | Standalone parse and timing check |

Main REST endpoints:

| Method and path | Purpose |
|---|---|
| `GET /api/projects` | List projects (without hidden ones) |
| `GET /api/link`, `GET /api/link/browse?path=` | Linking enabled?; folders and model files below the link root |
| `POST /api/projects` `{"name", "link", "writable"}` | Create a project (linked to a folder if `link` is given); `DELETE /api/projects/{p}` deletes a project (a linked one: only the link) |
| `PUT /api/projects/{p}/link` `{"writable": true}` | Switch a linked project between read-only and read-write |
| `GET /api/projects/{p}/version` | Model version; re-reads the files if they changed on disk (used for auto-refresh) |
| `GET /api/hidden-projects`, `PUT /api/projects/{p}/hidden` `{"hidden": true}` | List hidden projects; hide or show a project (files are kept) |
| `GET /api/projects/{p}/model` | Model tree, files and diagnostics |
| `GET /api/projects/{p}/diagram?view=general\|interconnection\|action\|sequence\|state\|case\|requirement&element=<qualified name>` | Diagram graph as JSON; with `format=svg\|pdf` the finished file (see below) |
| `GET/PUT/DELETE /api/projects/{p}/files/{path}` | Read or write model files (a write re-parses the model; header `X-Base-Hash` refuses the write with 409 if the file changed meanwhile) |
| `GET /api/projects/{p}/names[?library=1]`, `GET /api/projects/{p}/definition?file=&offset=`, `GET /api/library/file?path=` | Editor help: names for autocomplete; definition and hover info at a position; a standard library file |
| `POST /api/render?view=&element=` | Stateless: SysML text in, diagram JSON (or with `format=svg\|pdf` a file) out |

**File export parameters** (all optional, for `format=svg|pdf`): `depth` (levels shown, default all),
`hide` (comma-separated connection types, e.g. `verify,derive`), `hideKinds` (element kinds),
`routing` (`orthogonal`, `splines`, `polyline`), `direction` (`down`, `right`; requirements default
to `right`), `compact`, `labels`, `bundle`, `lanes` (`true`/`false`). Element ids are qualified
names; `$project` is the whole model. Example:

```sh
curl -OJ 'http://localhost:8080/api/projects/vehicle/diagram?view=state&element=VehicleModel::EngineStates&format=pdf'
```

The rendering runs with Node.js inside the image (`RENDER_CLI`, `NODE_BIN`); without it these
requests answer 501.

## License

Licensed under the [GNU General Public License v3.0 or later](LICENSE), with an additional
permission (GPL section 7) to combine it with the EPL-licensed SysML v2 Pilot Implementation and
the libraries it bundles; see [NOTICE](NOTICE).

Third-party components are downloaded at build time and are not part of this repository: the
OMG SysML v2 Pilot Implementation (EPL-2.0), elkjs (GPL-3.0-or-later, dual-licensed with EPL-2.0),
Monaco Editor and React (MIT). They
are included in the built frontend and the Docker image under their own licenses, see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

SysML and OMG are trademarks of the Object Management Group. This is an independent project, not
affiliated with or endorsed by the OMG.
