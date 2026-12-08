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
  - Requirements and state machine views are planned.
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
- **Editor:** Monaco editor with SysML highlighting, live parser and validation errors, and
  auto-save. Diagram and text are linked both ways: clicking an element shows its source, and the
  cursor position highlights the element in the diagram.
- **Export:** SVG and PNG from the browser. PDF and server-side export are planned.
- Light and dark themes, a model tree with search, and hover tooltips plus a details panel showing documentation.

## Installation with Docker (recommended)

**Requirements**

- Docker with Docker Compose
- Internet access during the build: it downloads npm packages and the Pilot Implementation release from GitHub
- About 1 GB of RAM for the running container

```sh
git clone https://github.com/linusseiffert/sysmlv2-visualizer.git
cd sysmlv2-visualizer
docker compose up --build -d
```

Open <http://localhost:8080>. On first start an empty data volume is seeded with the example
project `vehicle`.

**Your own models.** Projects are folders of `.sysml`/`.kerml` files under `/data/projects/<name>`.
You can create projects and files in the UI, or mount a host folder by replacing the volume in
`docker-compose.yml`:

```yaml
    volumes:
      - ./data:/data        # then put your models in ./data/projects/<project-name>/
```

**Edit in your IDE, view in the app (linked folders).** Instead of copying files into the data
folder, a folder on your machine can be linked: the app reads its `.sysml`/`.kerml` files in place
(including sub-folders) and redraws the open diagram about a second after you save a file in your
IDE. Choose the folder below which you want to link, in a `.env` file next to
`docker-compose.yml`:

```sh
SYSML_LINK_ROOT=/home/me/models     # mounted into the container as /host
```

Then restart (`docker compose up -d`) and use **+ Project → Link a folder**. A linked project is
**read-only** by default; **Allow editing in the app** (in the dialog or the … menu) switches it to
**read-write**, so the app's editor saves directly into your files (existing files are overwritten
in place and keep their owner). If a file was also saved in the IDE meanwhile, the app does not
overwrite it but reloads it. Append `:ro` to the mount in `docker-compose.yml` to rule out writing
altogether. Removing a linked project (… menu) only removes the link. Anyone who can reach the port can read the model files
below that folder; when running locally without Docker, set `LINK_ROOT` instead.

**Configuration** (environment variables)

| Variable | Default (image) | Meaning |
|---|---|---|
| `PORT` | `8080` | HTTP port |
| `DATA_DIR` | `/data` | Folder that holds `projects/` |
| `EXAMPLES_DIR` | `/app/examples` | Projects copied into an empty data folder |
| `SYSML_LIBRARY` | `/app/vendor/sysml.library` | SysML v2 standard library |
| `STATIC_DIR` | `/app/static` | Built frontend |
| `LINK_ROOT` | `/host` | Folder whose sub-folders can be linked as read-only projects (disabled if missing) |
| `LINK_ROOT_LABEL` | value of `LINK_ROOT` | How that folder is shown in the UI (the host path behind the mount) |

To build against a different Pilot Implementation release, pass the build args
`PILOT_RELEASE` (e.g. `2026-09.1`) and `PILOT_KERNEL_VERSION` (e.g. `0.63.1`).

> [!WARNING]
> There is no authentication: anyone who can reach the port can read and change all projects.
> Run it on your own machine or a trusted network, not on the public internet.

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

Useful commands:

```sh
npm run typecheck           # TypeScript checks for render + frontend
npm test                    # unit and layout-quality tests of the render engine (vitest)
npm run build               # production build of the frontend (frontend/dist)
node render/scripts/render-url.ts <project> <view> <elementId> out.svg   # render a diagram to SVG from the CLI
```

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
| `POST /api/projects` `{"name", "link", "writable"}` | Create a project (linked to a folder if `link` is given); `DELETE /api/projects/{p}` removes a linked project |
| `PUT /api/projects/{p}/link` `{"writable": true}` | Switch a linked project between read-only and read-write |
| `GET /api/projects/{p}/version` | Model version; re-reads the files if they changed on disk (used for auto-refresh) |
| `GET /api/hidden-projects`, `PUT /api/projects/{p}/hidden` `{"hidden": true}` | List hidden projects; hide or show a project (files are kept) |
| `GET /api/projects/{p}/model` | Model tree, files and diagnostics |
| `GET /api/projects/{p}/diagram?view=general\|interconnection\|action\|sequence\|case&element=<qualified name>` | Diagram graph as JSON |
| `GET/PUT/DELETE /api/projects/{p}/files/{path}` | Read or write model files (a write re-parses the model; header `X-Base-Hash` refuses the write with 409 if the file changed meanwhile) |
| `POST /api/render?view=&element=` | Stateless: SysML text in, diagram JSON out |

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
