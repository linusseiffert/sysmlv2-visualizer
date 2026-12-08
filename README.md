# sysmlv2-visualizer

Automatic diagrams for textual SysML v2 models, served as a self-hosted web app with a REST API.

## Purpose

SysML v2 models are written as text (`.sysml`), but reviewing structure and connections is much
easier in diagrams. This tool parses a multi-file SysML v2 project with the
[OMG SysML v2 Pilot Implementation](https://github.com/Systems-Modeling/SysML-v2-Pilot-Implementation)
and generates diagrams in a notation close to the SysML v2 standard. Nothing has to be drawn by hand.

- **Views:** General view (packages, definitions, usages, specialization, typing, satisfy,
  dependency, allocation) and Interconnection view (parts, ports with direction, connections,
  interfaces, bindings, flows, including inherited structure marked `^`).
  Requirements, Use case and Behavior views (state machines, action flows, sequence) are planned.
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
git clone <this repository> sysmlv2-visualizer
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

**Configuration** (environment variables)

| Variable | Default (image) | Meaning |
|---|---|---|
| `PORT` | `8080` | HTTP port |
| `DATA_DIR` | `/data` | Folder that holds `projects/` |
| `EXAMPLES_DIR` | `/app/examples` | Projects copied into an empty data folder |
| `SYSML_LIBRARY` | `/app/vendor/sysml.library` | SysML v2 standard library |
| `STATIC_DIR` | `/app/static` | Built frontend |

To build against a different Pilot Implementation release, pass the build args
`PILOT_RELEASE` (e.g. `2026-09.1`) and `PILOT_KERNEL_VERSION` (e.g. `0.63.1`).

There is no authentication: run it on a single machine or a trusted network.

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
| `GET /api/projects` | List projects |
| `GET /api/projects/{p}/model` | Model tree, files and diagnostics |
| `GET /api/projects/{p}/diagram?view=general\|interconnection&element=<qualified name>` | Diagram graph as JSON |
| `GET/PUT/DELETE /api/projects/{p}/files/{path}` | Read or write model files (a write re-parses the model) |
| `POST /api/render?view=&element=` | Stateless: SysML text in, diagram JSON out |

## License

The OMG SysML v2 Pilot Implementation is downloaded at build time and is licensed under
EPL-2.0 (its license is copied to `vendor/PILOT-LICENSE`).
